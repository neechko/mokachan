// ==================== AUTO CHIME-IN ====================
// Occasionally chimes into active channel conversations with a short,
// natural 1-line reaction using lightweight background models.

import {
  BOT_NAME,
  PREFIX,
  AUTO_CHIME_ENABLED,
  AUTO_CHIME_CHANCE,
  AUTO_CHIME_COOLDOWN_MS,
  AI_BACKGROUND_MODELS,
  CHANNEL_LOG_ENABLED,
  calculateTokenCost,
} from "./config.js";
import {
  getChannelLog,
  logChannelMessage,
  logTokenUsage,
  getGuildStyle,
} from "./database.js";
import { callAi } from "./aiClient.js";
import { formatServerVibeForPrompt } from "./speechStyle.js";
import { formatForDiscord } from "./discordFormat.js";

const lastChimeAt = new Map();
const chimeLocks = new Set();

export async function maybeAutoChime(client, msg) {
  if (!AUTO_CHIME_ENABLED) return;
  if (!msg?.guild || msg.author?.bot) return;
  if (!client?.user) return;

  const content = String(msg.content || "").trim();
  if (!content) return;

  // Abaikan command, mention langsung ke bot, pesan terlalu pendek, atau link doang
  if (content.toLowerCase().startsWith(PREFIX.toLowerCase())) return;
  if (
    content.startsWith(`<@${client.user.id}>`) ||
    content.startsWith(`<@!${client.user.id}>`)
  ) {
    return;
  }
  if (content.length < 8) return;
  if (/^https?:\/\/\S+$/i.test(content)) return;

  const channelId = msg.channel.id;
  if (chimeLocks.has(channelId)) return;

  const now = Date.now();
  const prev = lastChimeAt.get(channelId) || 0;
  if (now - prev < AUTO_CHIME_COOLDOWN_MS) return;

  // Cek peluang nimbrung
  if (Math.random() > AUTO_CHIME_CHANCE) return;

  chimeLocks.add(channelId);

  try {
    const recent = await getChannelLog(channelId, 14).catch(() => []);
    // Butuh minimal 3 pesan biar ada konteks obrolan yang jelas
    if (recent.length < 3) return;

    // Jangan nimbrung kalau bot baru aja ngomong di 2 pesan terakhir
    const tail = recent.slice(-2);
    if (tail.some((m) => m.is_bot || m.author_id === client.user.id)) {
      return;
    }

    const guildStyle = await getGuildStyle(msg.guild.id).catch(() => null);
    const vibeBlock = formatServerVibeForPrompt(guildStyle);

    const transcript = recent
      .map((m) => `${m.author_name || "User"}: ${m.content}`)
      .join("\n");

    const messages = [
      {
        role: "system",
        content: `
Kamu adalah ${BOT_NAME}, anggota tongkrongan di server Discord privat ini.
Kamu sedang menyimak obrolan di channel dan mau ikut nimbrung singkat secara natural.
${vibeBlock}

ATURAN KETAT:
- Tulis HANYA 1 kalimat reaksi/celetukan super singkat (maksimal 15 kata) yang nyambung sama topik terakhir.
- Sesuaikan gaya bahasa dan tingkat santai/tongkrongan dengan obrolan di channel.
- JANGAN menyapa ("halo", "hai guys"), JANGAN bersikap seperti asisten/customer service, JANGAN pakai tanda pagar atau list.
- Jika obrolannya terlalu pribadi/sensitif atau tidak ada celah natural untuk nimbrung, balas persis dengan kata: SKIP
        `.trim(),
      },
      {
        role: "user",
        content: `Obrolan terakhir di channel:\n${transcript}\n\nCeletukan singkat ${BOT_NAME}:`,
      },
    ];

    lastChimeAt.set(channelId, Date.now());

    const outcome = await callAi(messages, {
      models: AI_BACKGROUND_MODELS,
      useTools: false,
      temperature: 0.85,
      maxTokens: 100,
    });

    if (!outcome?.result) return;

    const raw = outcome.result.trim();
    if (!raw || /^skip$/i.test(raw)) return;

    const cleaned = formatForDiscord(raw).replace(/^["']|["']$/g, "").trim();
    if (!cleaned || cleaned.length > 220) return;

    const sentMsg = await msg.channel.send(cleaned).catch(() => null);
    if (!sentMsg) return;

    if (CHANNEL_LOG_ENABLED) {
      logChannelMessage({
        guildId: msg.guild.id,
        channelId,
        messageId: sentMsg.id,
        authorId: client.user.id,
        authorName: BOT_NAME,
        isBot: true,
        content: cleaned,
        createdAt: sentMsg.createdAt,
      }).catch(() => {});
    }

    if (outcome.usage) {
      const costUsd = calculateTokenCost(
        outcome.model,
        outcome.usage.prompt_tokens || 0,
        outcome.usage.completion_tokens || 0
      );

      logTokenUsage({
        userId: msg.author.id,
        channelId,
        guildId: msg.guild.id,
        model: outcome.model,
        promptTokens: outcome.usage.prompt_tokens || 0,
        completionTokens: outcome.usage.completion_tokens || 0,
        costUsd,
      }).catch(() => {});
    }
  } catch (error) {
    console.error("Auto-chime error:", error.message);
  } finally {
    chimeLocks.delete(channelId);
  }
}