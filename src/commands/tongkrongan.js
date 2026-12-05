// ==================== FITUR AI TONGKRONGAN ====================
// Commands:
//   - mquote (reply pesan / @member <teks> / random)
//   - mroast [@member]
//   - mship @member1 [@member2]
//   - msiapa <pertanyaan>
//   - mtopik [tema]

import discordjs from "discord.js";
const { EmbedBuilder, AttachmentBuilder } = discordjs;

import {
  BOT_NAME,
  PREFIX,
  AI_MODELS,
  AI_BACKGROUND_MODELS,
  MAX_OUTPUT_CHARS,
  calculateTokenCost,
} from "../config.js";

import {
  getOrCreateCompanion,
  getCompanionPublicInfo,
  listKnownCompanionUserIds,
  getRecentHistory,
  getAuthorChannelSamples,
  getGuildStyle,
  getChannelLog,
  logChannelMessage,
  logTokenUsage,
} from "../database.js";

import { callAi } from "../aiClient.js";
import { formatForDiscord, splitForDiscord } from "../discordFormat.js";

const DISCORD_HARD_LIMIT = 2000;

// ==================== DATABASE HELPER (HALL OF FAME QUOTES) ====================

let cachedQueryFn = null;
let quoteTableReady = false;

async function getQuoteQueryFn() {
  if (cachedQueryFn) return cachedQueryFn;
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return null;

  try {
    const mod = await import("postgres");
    const postgres = mod.default || mod;
    const sql = postgres(dbUrl, { ssl: "require", max: 2 });
    cachedQueryFn = async (text, params = []) => {
      const rows = await sql.unsafe(text, params);
      return Array.isArray(rows) ? rows : [];
    };
    return cachedQueryFn;
  } catch {}

  try {
    const mod = await import("pg");
    const pgPkg = mod.default || mod;
    const Pool = pgPkg.Pool || mod.Pool;
    const pool = new Pool({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false },
      max: 2,
    });
    cachedQueryFn = async (text, params = []) => {
      const res = await pool.query(text, params);
      return res?.rows || [];
    };
    return cachedQueryFn;
  } catch {}

  try {
    const mod = await import("@neondatabase/serverless");
    const neon = mod.neon || mod.default?.neon;
    if (neon) {
      const sql = neon(dbUrl);
      cachedQueryFn = async (text, params = []) => {
        const rows =
          typeof sql.query === "function"
            ? await sql.query(text, params)
            : await sql(text, params);
        return Array.isArray(rows) ? rows : rows?.rows || [];
      };
      return cachedQueryFn;
    }
  } catch {}

  return null;
}

async function ensureQuoteTable() {
  if (quoteTableReady) return true;
  const query = await getQuoteQueryFn();
  if (!query) return false;

  try {
    await query(`
      CREATE TABLE IF NOT EXISTS server_quotes (
        id SERIAL PRIMARY KEY,
        guild_id TEXT NOT NULL,
        channel_id TEXT,
        message_id TEXT,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        avatar_url TEXT,
        quote_text TEXT NOT NULL,
        saved_by_id TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await query(`
      CREATE INDEX IF NOT EXISTS idx_server_quotes_guild
      ON server_quotes (guild_id)
    `);
    quoteTableReady = true;
    return true;
  } catch (err) {
    console.error("ensureQuoteTable error:", err.message);
    return false;
  }
}

async function saveServerQuote({
  guildId,
  channelId,
  messageId,
  authorId,
  authorName,
  avatarUrl,
  quoteText,
  savedById,
}) {
  if (!guildId) return;
  const ready = await ensureQuoteTable();
  if (!ready) return;

  const query = await getQuoteQueryFn();
  if (!query) return;

  try {
    if (messageId) {
      const existing = await query(
        `SELECT id FROM server_quotes WHERE guild_id = $1 AND message_id = $2 LIMIT 1`,
        [guildId, messageId]
      );
      if (existing.length > 0) return;
    }

    await query(
      `INSERT INTO server_quotes
        (guild_id, channel_id, message_id, author_id, author_name, avatar_url, quote_text, saved_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        guildId,
        channelId || null,
        messageId || null,
        authorId,
        authorName,
        avatarUrl || null,
        quoteText,
        savedById || null,
      ]
    );
  } catch (err) {
    console.error("saveServerQuote error:", err.message);
  }
}

async function getRandomServerQuote(guildId) {
  if (!guildId) return null;
  const ready = await ensureQuoteTable();
  if (!ready) return null;

  const query = await getQuoteQueryFn();
  if (!query) return null;

  try {
    const rows = await query(
      `SELECT * FROM server_quotes WHERE guild_id = $1 ORDER BY RANDOM() LIMIT 1`,
      [guildId]
    );
    return rows[0] || null;
  } catch (err) {
    console.error("getRandomServerQuote error:", err.message);
    return null;
  }
}

// ==================== SHARED UTILITIES ====================

function safeParseFacts(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeParseStyle(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function summarizeStyleHabits(styleObj) {
  if (!styleObj || !styleObj.confident) return "Belum cukup sampel gaya ketik.";
  const notes = [];
  if (styleObj.casing) notes.push(`huruf: ${styleObj.casing}`);
  if (styleObj.formality) notes.push(`gaya: ${styleObj.formality}`);
  if (Array.isArray(styleObj.laughter) && styleObj.laughter.length > 0) {
    notes.push(`ketawa khas: ${styleObj.laughter.slice(0, 3).join(", ")}`);
  }
  if (Array.isArray(styleObj.particles) && styleObj.particles.length > 0) {
    notes.push(`partikel sering: ${styleObj.particles.slice(0, 4).join(", ")}`);
  }
  if (typeof styleObj.avgLength === "number") {
    notes.push(`rata-rata panjang pesan: ${Math.round(styleObj.avgLength)} karakter`);
  }
  return notes.join("; ") || "Gaya ketik standar.";
}

async function sendFormattedAiReply(msg, thinkingMessage, aiResponse, modelTag = "") {
  const { result, model, usage } = aiResponse;
  const cleaned = formatForDiscord(result);
  const budget = Math.min(MAX_OUTPUT_CHARS, DISCORD_HARD_LIMIT);
  const chunks = splitForDiscord(cleaned, budget);

  if (!chunks.length) {
    return thinkingMessage.edit(`${BOT_NAME} gagal menyusun jawaban.`);
  }

  const sent = await thinkingMessage
    .edit(chunks[0])
    .catch(() => msg.channel.send(chunks[0]));

  const sentMessages = [sent];
  for (let i = 1; i < chunks.length; i++) {
    sentMessages.push(await msg.channel.send(chunks[i]));
  }

  for (let i = 0; i < sentMessages.length; i++) {
    logChannelMessage({
      guildId: msg.guild?.id || null,
      channelId: msg.channel.id,
      messageId: sentMessages[i].id,
      authorId: msg.client.user.id,
      authorName: BOT_NAME,
      isBot: true,
      content: chunks[i],
      replyToMessageId: msg.id,
      createdAt: sentMessages[i].createdAt,
    }).catch(() => {});
  }

  if (usage) {
    const costUsd = calculateTokenCost(
      model || modelTag,
      usage.prompt_tokens || 0,
      usage.completion_tokens || 0
    );
    logTokenUsage({
      userId: msg.author.id,
      channelId: msg.channel.id,
      guildId: msg.guild?.id || null,
      model: model || modelTag,
      promptTokens: usage.prompt_tokens || 0,
      completionTokens: usage.completion_tokens || 0,
      costUsd,
    }).catch(() => {});
  }

  return sent;
}

// ==================== 1. MQUOTE (KARTU KUTIPAN ESTETIK) ====================

function wrapCanvasText(ctx, text, maxWidth) {
  const paragraphs = String(text || "").split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }

    let currentLine = "";
    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(testLine).width <= maxWidth) {
        currentLine = testLine;
      } else {
        if (currentLine) lines.push(currentLine);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = "";
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = word;
        }
      }
    }
    if (currentLine) lines.push(currentLine);
  }

  return lines;
}

async function renderQuoteCardPng({
  quoteText,
  authorName,
  authorTag,
  avatarUrl,
  dateLabel,
  serverName,
}) {
  let canvasMod = null;
  try {
    canvasMod = await import("@napi-rs/canvas");
  } catch {
    try {
      canvasMod = await import("canvas");
    } catch {
      return null;
    }
  }

  const createCanvas =
    canvasMod.createCanvas || canvasMod.default?.createCanvas;
  const loadImage = canvasMod.loadImage || canvasMod.default?.loadImage;
  if (!createCanvas || !loadImage) return null;

  const width = 1200;
  const height = 630;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, "#0d1017");
  bgGrad.addColorStop(0.55, "#151a28");
  bgGrad.addColorStop(1, "#1d2236");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(210, 315, 20, 210, 315, 320);
  glow.addColorStop(0, "rgba(88, 101, 242, 0.25)");
  glow.addColorStop(1, "rgba(88, 101, 242, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, width - 56, height - 56);

  const avatarX = 190;
  const avatarY = 275;
  const avatarRadius = 96;

  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarX, avatarY, avatarRadius + 6, 0, Math.PI * 2);
  ctx.fillStyle = "#5865f2";
  ctx.fill();
  ctx.restore();

  let avatarLoaded = false;
  if (avatarUrl) {
    try {
      const res = await fetch(avatarUrl, {
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const img = await loadImage(buf);
        ctx.save();
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(
          img,
          avatarX - avatarRadius,
          avatarY - avatarRadius,
          avatarRadius * 2,
          avatarRadius * 2
        );
        ctx.restore();
        avatarLoaded = true;
      }
    } catch {
      // Fallback initial circle below
    }
  }

  if (!avatarLoaded) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
    ctx.fillStyle = "#2b3147";
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 72px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      String(authorName || "?").charAt(0).toUpperCase(),
      avatarX,
      avatarY
    );
    ctx.restore();
  }

  ctx.fillStyle = "rgba(88, 101, 242, 0.35)";
  ctx.font = "bold 140px Georgia, serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("“", 340, 62);

  const textX = 365;
  const maxTextWidth = 755;
  let fontSize = 38;
  ctx.font = `italic ${fontSize}px Georgia, serif`;
  let lines = wrapCanvasText(ctx, quoteText, maxTextWidth);

  if (lines.length > 5) {
    fontSize = 31;
    ctx.font = `italic ${fontSize}px Georgia, serif`;
    lines = wrapCanvasText(ctx, quoteText, maxTextWidth);
  }
  if (lines.length > 7) {
    fontSize = 26;
    ctx.font = `italic ${fontSize}px Georgia, serif`;
    lines = wrapCanvasText(ctx, quoteText, maxTextWidth);
  }

  const maxLines = 8;
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -3)}...`;
  }

  const lineHeight = Math.round(fontSize * 1.38);
  const blockHeight = lines.length * lineHeight;
  let startY = Math.max(145, Math.round(255 - blockHeight / 2));

  ctx.fillStyle = "#f3f4f8";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (const line of lines) {
    ctx.fillText(line, textX, startY);
    startY += lineHeight;
  }

  const footerY = 478;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(textX, footerY - 18);
  ctx.lineTo(width - 80, footerY - 18);
  ctx.stroke();

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 28px sans-serif";
  ctx.fillText(`— ${authorName}`, textX, footerY);

  ctx.fillStyle = "#9aa4bf";
  ctx.font = "20px sans-serif";
  const subMeta = [authorTag, dateLabel].filter(Boolean).join("  •  ");
  ctx.fillText(subMeta, textX, footerY + 38);

  ctx.fillStyle = "rgba(154, 164, 191, 0.55)";
  ctx.font = "18px sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(
    serverName ? `${serverName} • ${BOT_NAME}` : BOT_NAME,
    width - 60,
    height - 52
  );

  return canvas.toBuffer("image/png");
}

export async function handleQuoteCommand(msg, rawArgs = "") {
  const args = String(rawArgs || "").trim();

  let quoteText = "";
  let authorName = "";
  let authorTag = "";
  let authorId = "";
  let avatarUrl = "";
  let messageId = null;
  let timestamp = new Date();
  let isRandomRecall = false;

  // Mode 1: mquote random / acak
  if (/^(random|acak)$/i.test(args)) {
    if (!msg.guild) {
      return msg.reply("Fitur `mquote random` cuma bisa dipakai di dalam server.");
    }
    const saved = await getRandomServerQuote(msg.guild.id);
    if (!saved) {
      return msg.reply(
        `Belum ada kutipan yang tersimpan di server ini. Reply pesan kocak temanmu pakai \`${PREFIX}quote\` dulu!`
      );
    }
    isRandomRecall = true;
    quoteText = saved.quote_text;
    authorName = saved.author_name;
    authorId = saved.author_id;
    avatarUrl = saved.avatar_url || "";
    timestamp = saved.created_at ? new Date(saved.created_at) : new Date();
  }
  // Mode 2: Reply pesan seseorang lalu ketik mquote
  else if (msg.reference?.messageId && typeof msg.fetchReference === "function") {
    const refMsg = await msg.fetchReference().catch(() => null);
    if (!refMsg) {
      return msg.reply("Gagal mengambil pesan yang kamu reply.");
    }

    const extracted =
      refMsg.content?.trim() ||
      refMsg.embeds?.[0]?.description?.trim() ||
      refMsg.embeds?.[0]?.title?.trim() ||
      "";

    if (!extracted) {
      return msg.reply(
        "Pesan yang kamu reply nggak ada teksnya (cuma gambar/stiker)."
      );
    }

    quoteText = extracted.slice(0, 420);
    authorId = refMsg.author.id;
    authorName =
      refMsg.member?.displayName ||
      refMsg.author.globalName ||
      refMsg.author.username;
    authorTag = `@${refMsg.author.username}`;
    avatarUrl = refMsg.author.displayAvatarURL({ extension: "png", size: 256 });
    messageId = refMsg.id;
    timestamp = refMsg.createdAt || new Date();
  }
  // Mode 3: Manual mquote @teman <kata-kata>
  else {
    const mentionedUser = msg.mentions?.users?.first();
    const cleanedText = args
      .replace(/<@!?\d+>/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!mentionedUser || !cleanedText) {
      return msg.reply(
        `Cara pakai:\n• Reply pesan teman lalu ketik \`${PREFIX}quote\`\n• Atau ketik \`${PREFIX}quote @teman kata-kata legendarisnya\`\n• Atau ketik \`${PREFIX}quote random\` buat buka arsip kutipan server`
      );
    }

    const member = msg.guild
      ? await msg.guild.members.fetch(mentionedUser.id).catch(() => null)
      : null;

    quoteText = cleanedText.slice(0, 420);
    authorId = mentionedUser.id;
    authorName =
      member?.displayName ||
      mentionedUser.globalName ||
      mentionedUser.username;
    authorTag = `@${mentionedUser.username}`;
    avatarUrl = mentionedUser.displayAvatarURL({ extension: "png", size: 256 });
    messageId = msg.id;
  }

  const dateLabel = timestamp.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  if (!isRandomRecall && msg.guild) {
    saveServerQuote({
      guildId: msg.guild.id,
      channelId: msg.channel.id,
      messageId,
      authorId,
      authorName,
      avatarUrl,
      quoteText,
      savedById: msg.author.id,
    }).catch(() => {});
  }

  const pngBuffer = await renderQuoteCardPng({
    quoteText,
    authorName,
    authorTag,
    avatarUrl,
    dateLabel,
    serverName: msg.guild?.name || "",
  });

  if (pngBuffer) {
    const attachment = new AttachmentBuilder(pngBuffer, {
      name: "mokachan-quote.png",
    });
    return msg.reply({
      content: isRandomRecall
        ? `📜 **Arsip Kutipan Server** — **${authorName}**`
        : undefined,
      files: [attachment],
    });
  }

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setAuthor({
      name: `${authorName}${authorTag ? ` (${authorTag})` : ""}`,
      iconURL: avatarUrl || undefined,
    })
    .setDescription(`> *"${quoteText}"*`)
    .setFooter({
      text: `${
        isRandomRecall ? "Arsip Kutipan Server" : "Tersimpan ke Hall of Fame"
      } • ${dateLabel}`,
    });

  return msg.reply({ embeds: [embed] });
}

// ==================== 2. MROAST (AI ROAST BERBASIS MEMORI) ====================

export async function handleRoastCommand(msg) {
  const targetUser =
    msg.mentions?.users?.find((u) => u.id !== msg.client.user.id) || msg.author;

  if (
    msg.mentions?.users?.has(msg.client.user.id) &&
    msg.mentions.users.size === 1
  ) {
    return msg.reply(
      "Ngapain nge-roast aku? Ntar ku-bocorin riwayat chat kalian semua di sini."
    );
  }

  const member = msg.guild
    ? await msg.guild.members.fetch(targetUser.id).catch(() => null)
    : null;
  const displayName =
    member?.displayName || targetUser.globalName || targetUser.username;

  const [state, recentSamples, recentAiHistory] = await Promise.all([
    getOrCreateCompanion(targetUser.id),
    getAuthorChannelSamples(msg.channel.id, targetUser.id, 15).catch(() => []),
    getRecentHistory(targetUser.id, 5).catch(() => []),
  ]);

  const facts = safeParseFacts(state.facts);
  const styleObj = safeParseStyle(state.speech_style);
  const styleSummary = summarizeStyleHabits(styleObj);

  const dossierLines = [
    `Target: ${displayName} (@${targetUser.username})`,
    state.nickname ? `Nama panggilan: ${state.nickname}` : null,
    `Total interaksi dengan ${BOT_NAME}: ${state.interaction_count || 0}x`,
    `Kebiasaan ketik: ${styleSummary}`,
    state.summary ? `Ringkasan kepribadian/aktivitas: ${state.summary}` : null,
    facts.length ? `Fakta tercatat:\n${facts.map((f) => `- ${f}`).join("\n")}` : null,
    recentSamples.length
      ? `Contoh chat terakhirnya di channel:\n${recentSamples
          .slice(0, 10)
          .map((s) => `- "${s.slice(0, 140)}"`)
          .join("\n")}`
      : null,
    recentAiHistory.length
      ? `Hal yang baru dia tanyain ke bot:\n${recentAiHistory
          .map((h) => `- "${String(h.prompt || "").slice(0, 100)}"`)
          .join("\n")}`
      : null,
  ].filter(Boolean);

  const thinkingMessage = await msg.reply(
    `Lagi nyiapin bahan roast buat **${displayName}**...`
  );

  const promptMessages = [
    {
      role: "system",
      content: `Kamu adalah ${BOT_NAME}, AI anak tongkrongan Discord yang cerdas, tengil, dan humoris.
Tugasmu: bikin 1 roast bercandaan yang tajam, lucu, dan personal buat target berdasarkan dossier memori & kebiasaan chat aslinya di bawah.

Aturan wajib:
- Bahasa Indonesia gaul tongkrongan yang natural (pakai aku/kamu atau gue/lu secara konsisten, jangan kaku).
- Serang kebiasaan chat-nya, gaya ketawanya, topik yang sering dia bahas, atau fakta uniknya secara kocak.
- DILARANG bawa SARA, agama, fisik sensitif, atau penghinaan kasar yang kelewatan. Ini roasting tongkrongan antar teman akrab.
- Tulis langsung dalam 1–2 paragraf pendek tanpa judul, tanpa tabel, tanpa bullet list, dan tanpa basa-basi pembuka.`,
    },
    {
      role: "user",
      content: `Roast member ini sekarang:\n\n${dossierLines.join("\n\n")}`,
    },
  ];

  const aiResponse = await callAi(promptMessages, {
    models: AI_MODELS,
    useTools: false,
    temperature: 0.9,
    maxTokens: 1500,
  });

  if (!aiResponse) {
    return thinkingMessage.edit("Lagi kehabisan bahan roast, coba bentar lagi ya.");
  }

  return sendFormattedAiReply(msg, thinkingMessage, aiResponse);
}

// ==================== 3. MSHIP (CEK KECOCOKAN TONGKRONGAN) ====================

function computeDailyShipScore(idA, idB) {
  const pair = [String(idA), String(idB)].sort().join(":");
  const dayKey = new Date().toISOString().slice(0, 10);
  const seed = `${pair}:${dayKey}`;

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 101;
}

function buildProgressBar(percent) {
  const filled = Math.round(percent / 10);
  return `${"█".repeat(filled)}${"░".repeat(10 - filled)} **${percent}%**`;
}

export async function handleShipCommand(msg) {
  const mentioned = [
    ...msg.mentions.users
      .filter((u) => u.id !== msg.client.user.id)
      .values(),
  ];

  let user1 = null;
  let user2 = null;

  if (mentioned.length >= 2) {
    [user1, user2] = mentioned;
  } else if (mentioned.length === 1) {
    user1 = msg.author;
    user2 = mentioned[0];
  } else {
    return msg.reply(
      `Tag minimal 1 member buat dicek kecocokannya.\nContoh: \`${PREFIX}ship @teman\` atau \`${PREFIX}ship @teman1 @teman2\``
    );
  }

  const [m1, m2] = await Promise.all([
    msg.guild ? msg.guild.members.fetch(user1.id).catch(() => null) : null,
    msg.guild ? msg.guild.members.fetch(user2.id).catch(() => null) : null,
  ]);

  const name1 = m1?.displayName || user1.globalName || user1.username;
  const name2 = m2?.displayName || user2.globalName || user2.username;
  const score = computeDailyShipScore(user1.id, user2.id);

  const [state1, state2, samples1, samples2] = await Promise.all([
    getOrCreateCompanion(user1.id),
    getOrCreateCompanion(user2.id),
    getAuthorChannelSamples(msg.channel.id, user1.id, 8).catch(() => []),
    getAuthorChannelSamples(msg.channel.id, user2.id, 8).catch(() => []),
  ]);

  const thinkingMessage = await msg.reply(
    `Lagi ngitung chemistry antara **${name1}** & **${name2}**...`
  );

  const profile1 = [
    `Member 1: ${name1}`,
    state1.summary ? `Ringkasan: ${state1.summary}` : null,
    `Gaya ketik: ${summarizeStyleHabits(safeParseStyle(state1.speech_style))}`,
    samples1.length
      ? `Contoh chat: ${samples1.slice(0, 4).map((s) => `"${s.slice(0, 90)}"`).join(", ")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const profile2 = [
    `Member 2: ${name2}`,
    state2.summary ? `Ringkasan: ${state2.summary}` : null,
    `Gaya ketik: ${summarizeStyleHabits(safeParseStyle(state2.speech_style))}`,
    samples2.length
      ? `Contoh chat: ${samples2.slice(0, 4).map((s) => `"${s.slice(0, 90)}"`).join(", ")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const promptMessages = [
    {
      role: "system",
      content: `Kamu adalah ${BOT_NAME}, mak comblang & pengamat dinamika tongkrongan di Discord.
Tugasmu menganalisis kecocokan/chemistry antara dua member berdasarkan skor hari ini (${score}%) dan profil asli mereka.
Balas HANYA dalam JSON valid tanpa markdown fence:
{"ship_name": "gabungan nama unik mereka", "verdict": "analisis kocak & relatable 2-3 kalimat soal dinamika mereka di tongkrongan"}`,
    },
    {
      role: "user",
      content: `Skor kecocokan: ${score}%\n\n${profile1}\n\n${profile2}`,
    },
  ];

  const aiResponse = await callAi(promptMessages, {
    models: AI_BACKGROUND_MODELS,
    useTools: false,
    temperature: 0.85,
    maxTokens: 1024,
  });

  let shipName = `${name1.slice(0, Math.ceil(name1.length / 2))}${name2.slice(
    Math.floor(name2.length / 2)
  )}`;
  let verdict =
    score >= 80
      ? "Satu frekuensi banget, kalau udah ngobrol di channel bisa lupa waktu."
      : score >= 50
      ? "Lumayan nyambung, walau kadang beda frekuensi tapi tetap asik diajak mabar atau ngobrol."
      : "Kayak minyak sama air, justru karena beda banget malah sering bikin obrolan rame.";

  if (aiResponse?.result) {
    try {
      const cleaned = aiResponse.result.replace(/```json|```/gi, "").trim();
      const parsed = JSON.parse(cleaned);
      if (parsed.ship_name) shipName = String(parsed.ship_name).slice(0, 60);
      if (parsed.verdict) verdict = String(parsed.verdict).slice(0, 600);
    } catch {
      verdict = formatForDiscord(aiResponse.result).slice(0, 600);
    }
  }

  const embed = new EmbedBuilder()
    .setTitle(`💞 Chemistry Check: ${name1} × ${name2}`)
    .setDescription(
      [
        `**Nama Duo:** ${shipName}`,
        `**Tingkat Kecocokan:** ${buildProgressBar(score)}`,
        "",
        verdict,
      ].join("\n")
    )
    .setColor(score >= 75 ? 0xeb459e : score >= 45 ? 0x5865f2 : 0x99aab5)
    .setFooter({ text: `${BOT_NAME} • Skor di-refresh setiap hari` });

  return thinkingMessage.edit({ content: "", embeds: [embed] });
}

// ==================== 4. MSIAPA (DETEKTIF TONGKRONGAN) ====================

export async function handleSiapaCommand(msg, rawArgs = "") {
  const question = String(rawArgs || "").trim();
  if (!question) {
    return msg.reply(
      `Tulis pertanyaannya setelah \`${PREFIX}siapa\`, contoh: \`${PREFIX}siapa yang paling sering begadang?\``
    );
  }

  const [knownIds, channelLogs] = await Promise.all([
    listKnownCompanionUserIds(msg.author.id).catch(() => []),
    getChannelLog(msg.channel.id, 60).catch(() => []),
  ]);

  const candidateIds = [
    ...new Set([msg.author.id, ...knownIds.slice(0, 15)]),
  ];

  const memberDossiers = [];
  for (const uid of candidateIds) {
    let displayName = null;
    if (msg.guild) {
      const member = await msg.guild.members.fetch(uid).catch(() => null);
      if (!member) continue;
      displayName = member.displayName;
    } else if (uid === msg.author.id) {
      displayName = msg.author.username;
    } else {
      continue;
    }

    const info = await getCompanionPublicInfo(uid).catch(() => null);
    const facts = safeParseFacts(info?.facts);
    if (!info?.summary && facts.length === 0 && uid !== msg.author.id) continue;

    memberDossiers.push(
      `- **${displayName}**: ${info?.summary || "Member aktif"}${
        facts.length ? ` | Fakta: ${facts.slice(0, 4).join("; ")}` : ""
      }`
    );
  }

  const recentTranscript = channelLogs
    .filter((r) => !r.is_bot && r.content)
    .slice(-25)
    .map((r) => `${r.author_name}: ${String(r.content).slice(0, 120)}`)
    .join("\n");

  const thinkingMessage = await msg.reply(
    `Lagi nyelidikin anak-anak server buat jawab pertanyaanmu...`
  );

  const promptMessages = [
    {
      role: "system",
      content: `Kamu adalah ${BOT_NAME}, detektif tongkrongan yang hafal kelakuan anak-anak di server Discord ini.
Tugasmu menjawab pertanyaan "siapa yang paling..." dengan menunjuk 1 pemenang utama (dan opsional 1 runner-up) dari daftar member server di bawah.

Aturan wajib:
- HANYA pilih nama yang benar-benar ada di daftar member atau log obrolan di bawah. Jangan ngarang nama member!
- Kasih alasan kocak + "barang bukti" dari fakta/kebiasaan chat mereka di server.
- Gaya bahasa Indonesia tongkrongan santai, langsung sebut nama pemenangnya di kalimat pertama. Jangan pakai tabel atau heading #.`,
    },
    {
      role: "user",
      content: [
        `Pertanyaan: "${question}"`,
        "",
        "Profil Member Server:",
        memberDossiers.length ? memberDossiers.join("\n") : "- Belum banyak data profil tersimpan.",
        "",
        "Cuplikan Obrolan Terakhir di Channel:",
        recentTranscript || "(kosong)",
      ].join("\n"),
    },
  ];

  const aiResponse = await callAi(promptMessages, {
    models: AI_MODELS,
    useTools: false,
    temperature: 0.85,
    maxTokens: 1500,
  });

  if (!aiResponse) {
    return thinkingMessage.edit("Gagal nyelidikin server barusan, coba ulangi ya.");
  }

  return sendFormattedAiReply(msg, thinkingMessage, aiResponse);
}

// ==================== 5. MTOPIK (PEMANTIK OBROLAN CERDAS) ====================

export async function handleTopikCommand(msg, rawArgs = "") {
  const themeHint = String(rawArgs || "").trim();

  const [channelLogs, guildStyle] = await Promise.all([
    getChannelLog(msg.channel.id, 30).catch(() => []),
    msg.guild ? getGuildStyle(msg.guild.id).catch(() => null) : null,
  ]);

  const recentTopics = channelLogs
    .filter((r) => r.content)
    .slice(-15)
    .map((r) => `${r.author_name}: ${String(r.content).slice(0, 100)}`)
    .join("\n");

  const vibeSummary = summarizeStyleHabits(guildStyle);

  const thinkingMessage = await msg.reply("Lagi nyari topik obrolan yang pas...");

  const promptMessages = [
    {
      role: "system",
      content: `Kamu adalah ${BOT_NAME}, teman nongkrong yang jago ngeramein grup Discord pas lagi sepi.
Tugasmu melempar 1 topik diskusi, dilema receh ("mending mana"), atau hot take yang seru buat dibahas bareng anak-anak server.

Aturan wajib:
- Sesuaikan gaya bahasa dengan vibe server (${vibeSummary}).
- Jangan ulangi topik yang baru saja dibahas di log channel terakhir.
- Langsung lempar pertanyaannya dengan gaya natural kayak teman sendiri, maksimal 3 kalimat pendek. Tanpa salam pembuka, tanpa list pilihan panjang, tanpa hashtag.`,
    },
    {
      role: "user",
      content: [
        themeHint ? `Request tema dari user: ${themeHint}` : "Tema bebas yang seru buat nongkrong.",
        "",
        "Obrolan terakhir di channel (biar nggak dobel topik):",
        recentTopics || "(channel masih sepi)",
      ].join("\n"),
    },
  ];

  const aiResponse = await callAi(promptMessages, {
    models: AI_BACKGROUND_MODELS,
    useTools: false,
    temperature: 0.92,
    maxTokens: 1024,
  });

  if (!aiResponse) {
    return thinkingMessage.edit("Lagi buntu ide topik, coba panggil lagi bentar ya.");
  }

  return sendFormattedAiReply(msg, thinkingMessage, aiResponse);
}