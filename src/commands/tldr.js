// ==================== CHANNEL CHAT RECAP (mtldr) ====================

import discordjs from "discord.js";
const { EmbedBuilder } = discordjs;
import {
  BOT_NAME,
  PREFIX,
  COMMANDS,
  AI_BACKGROUND_MODELS,
  CHANNEL_LOG_ENABLED,
  calculateTokenCost,
} from "../config.js";
import {
  getChannelLog,
  getGuildStyle,
  logTokenUsage,
} from "../database.js";
import { callAi } from "../aiClient.js";
import { formatServerVibeForPrompt } from "../speechStyle.js";
import { formatForDiscord } from "../discordFormat.js";

const DEFAULT_COUNT = 60;
const MIN_COUNT = 15;
const MAX_COUNT = 150;

function parseCount(rawArgs) {
  const num = parseInt(String(rawArgs || "").trim(), 10);
  if (!Number.isFinite(num)) return DEFAULT_COUNT;
  return Math.max(MIN_COUNT, Math.min(MAX_COUNT, num));
}

function formatTime(isoDate) {
  if (!isoDate) return "";
  try {
    return new Date(isoDate).toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export async function handleTldrCommand(msg, rawArgs = "") {
  if (!msg.guild) {
    return msg.reply("Command ini cuma bisa dipakai di dalam server Discord.");
  }

  if (!CHANNEL_LOG_ENABLED) {
    return msg.reply("Fitur pencatatan riwayat channel lagi dimatiin di konfigurasi bot.");
  }

  const count = parseCount(rawArgs);
  const logs = await getChannelLog(msg.channel.id, count + 1).catch(() => []);

  // Kecualikan pesan command mtldr itu sendiri biar nggak ikut dirangkum
  const filtered = logs.filter((row) => row.message_id !== msg.id).slice(-count);

  if (filtered.length < 5) {
    return msg.reply(
      `Obrolan di channel ini masih terlalu sedikit (${filtered.length} pesan) buat dirangkum.`
    );
  }

  const loadingMsg = await msg.reply(
    `${BOT_NAME} lagi baca ${filtered.length} pesan terakhir di <#${msg.channel.id}>...`
  );

  const guildStyle = await getGuildStyle(msg.guild.id).catch(() => null);
  const vibeBlock = formatServerVibeForPrompt(guildStyle);

  const transcript = filtered
    .map((row) => {
      const time = formatTime(row.created_at);
      const author = row.is_bot ? `${BOT_NAME} (bot)` : row.author_name || "Member";
      const text = String(row.content || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 260);
      return `[${time}] ${author}: ${text}`;
    })
    .join("\n");

  const messages = [
    {
      role: "system",
      content: `
Kamu adalah ${BOT_NAME}, anggota tongkrongan di server Discord privat ini.
Tugasmu merangkum obrolan terakhir di channel untuk member yang baru nimbrung atau ketinggalan obrolan.
${vibeBlock}

ATURAN FORMAT DISCORD (WAJIB):
- Pakai gaya bahasa santai tongkrongan yang enak dibaca, langsung ke inti tanpa basa-basi pembuka/penutup.
- Kelompokkan rangkuman per topik utama pakai **Bold** dan bullet point singkat (maksimal 5 topik).
- Sebutkan nama member yang terlibat di tiap topik biar jelas siapa ngomongin apa.
- DILARANG pakai tabel Markdown (|---|) dan DILARANG pakai heading (#, ##, ###).
      `.trim(),
    },
    {
      role: "user",
      content: `Berikut ${filtered.length} pesan terakhir di channel #${msg.channel.name}:\n\n${transcript}\n\nTolong bikinin TL;DR-nya.`,
    },
  ];

  const outcome = await callAi(messages, {
    models: AI_BACKGROUND_MODELS,
    useTools: false,
    temperature: 0.5,
    maxTokens: 750,
  });

  if (!outcome?.result) {
    return loadingMsg.edit(
      `Gagal bikin rangkuman obrolan karena AI provider lagi bermasalah. Coba bentar lagi ya.`
    );
  }

  const cleaned = formatForDiscord(outcome.result).slice(0, 3900);

  if (outcome.usage) {
    const costUsd = calculateTokenCost(
      outcome.model,
      outcome.usage.prompt_tokens || 0,
      outcome.usage.completion_tokens || 0
    );

    logTokenUsage({
      userId: msg.author.id,
      channelId: msg.channel.id,
      guildId: msg.guild.id,
      model: outcome.model,
      promptTokens: outcome.usage.prompt_tokens || 0,
      completionTokens: outcome.usage.completion_tokens || 0,
      costUsd,
    }).catch(() => {});
  }

  const embed = new EmbedBuilder()
    .setTitle(`TL;DR — #${msg.channel.name}`)
    .setDescription(cleaned)
    .setColor(0x00b894)
    .setFooter({
      text: `${BOT_NAME} • Merangkum ${filtered.length} pesan terakhir (${PREFIX}${COMMANDS.tldr} [15-150])`,
    })
    .setTimestamp();

  return loadingMsg.edit({ content: "", embeds: [embed] });
}