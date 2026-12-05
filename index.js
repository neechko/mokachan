import discordjs from "discord.js";
const { Client, GatewayIntentBits } = discordjs;

import {
  DISCORD_TOKEN,
  NOTIFY_CHANNEL_ID,
  BOT_NAME,
  PREFIX,
  COMMANDS,
  AI_ENDPOINT,
  AI_MODELS,
  AI_BACKGROUND_MODELS,
  CHANNEL_LOG_ENABLED,
  CHANNEL_LOG_RETAIN_COUNT,
  ALLOW_MENTION_TRIGGER,
  AUTO_CHIME_ENABLED,
  MUSIC_ENABLED,
  validateConfig,
} from "./src/config.js";

import { commandMatches } from "./src/commandMatcher.js";
import {
  initDB,
  closeDB,
  logChannelMessage,
  trimChannelLog,
} from "./src/database.js";

import { handleAiCommand } from "./src/commands/ai.js";
import { handleHistoryCommand } from "./src/commands/history.js";
import { handleClearHistoryCommand } from "./src/commands/clearHistory.js";
import { handleStatsCommand } from "./src/commands/stats.js";
import { handleHelpCommand } from "./src/commands/help.js";
import { handlePingCommand } from "./src/commands/ping.js";
import { handleLyricsCommand } from "./lyrics.js";
import { handleClaimCommand } from "./src/commands/claim.js";
import { handleKoleksiCommand } from "./src/commands/koleksi.js";
import { handleProfilCommand } from "./src/commands/profil.js";
import { handleResetCompanionCommand } from "./src/commands/resetCompanion.js";
import { handleSetSpawnChannelCommand } from "./src/commands/setSpawnChannel.js";
import { handleAdminCardCommand } from "./src/commands/adminCard.js";
import { handleDiskUsageCommand } from "./src/commands/diskUsage.js";
import { handleSetNicknameCommand } from "./src/commands/setNickname.js";
import { handleUsageCommand } from "./src/commands/usage.js";
import { handleTldrCommand } from "./src/commands/tldr.js";
import {
  handleFavoriteCommand,
  handleTradeCommand,
  handleTopCardCommand,
} from "./src/commands/cardSocial.js";
import {
  handleQuoteCommand,
  handleRoastCommand,
  handleShipCommand,
  handleSiapaCommand,
  handleTopikCommand,
} from "./src/commands/tongkrongan.js";

import { maybeSpawnCharacter } from "./src/characterSpawn.js";
import { recordPassiveMessage } from "./src/passiveLearning.js";
import { maybeAutoChime } from "./src/autoChime.js";
import { startReminderWorker, stopReminderWorker } from "./src/reminderWorker.js";
import { runMaintenance } from "./src/maintenance.js";

validateConfig();

// ==================== GLOBAL SAFETY NET ====================

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection (bot stays alive):", reason);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception (bot stays alive):", error);
});

// ==================== DISCORD CLIENT ====================

const intents = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
];

if (MUSIC_ENABLED) {
  intents.push(GatewayIntentBits.GuildVoiceStates);
}

const client = new Client({ intents });

let musicHandlers = null;
let musicReady = false;

// ==================== CONNECTION DIAGNOSTICS ====================

client.on("error", (error) => {
  console.error("Discord client error:", error.message);
});

client.on("warn", (info) => {
  console.warn("Discord client warning:", info);
});

client.on("shardError", (error, shardId) => {
  console.error(`Shard ${shardId} error:`, error.message);
});

client.on("shardDisconnect", (event, shardId) => {
  console.warn(
    `Shard ${shardId} disconnected -- code: ${event.code}, reason: ${event.reason}`
  );
});

client.on("shardReconnecting", (shardId) => {
  console.log(`Shard ${shardId} reconnecting...`);
});

client.on("shardResume", (shardId, replayedEvents) => {
  console.log(`Shard ${shardId} resumed, ${replayedEvents} events replayed.`);
});

// ==================== READY ====================

client.once("clientReady", async () => {
  console.log(`${BOT_NAME} is ready. Logged in as ${client.user.tag}`);
  console.log(`AI endpoint: ${AI_ENDPOINT}`);
  console.log(`AI primary fallback order: ${AI_MODELS.join(" -> ")}`);
  console.log(`AI background models: ${AI_BACKGROUND_MODELS.join(" -> ")}`);
  console.log(`Prefix: ${PREFIX}`);
  console.log(`AI command: ${PREFIX}${COMMANDS.ai}`);
  console.log(`Mention trigger: ${ALLOW_MENTION_TRIGGER ? "enabled" : "disabled"}`);
  console.log(`Auto chime-in: ${AUTO_CHIME_ENABLED ? "enabled" : "disabled"}`);
  console.log(
    process.env.DATABASE_URL
      ? "Database: Neon PostgreSQL connected."
      : "Database: DATABASE_URL is not set."
  );
  console.log(
    `Channel transcript logging: ${CHANNEL_LOG_ENABLED ? "enabled" : "disabled"}`
  );

  startReminderWorker(client);

  if (MUSIC_ENABLED) {
    try {
      const { initMusicPlayer } = await import("./src/musicPlayer.js");
      musicHandlers = await import("./src/commands/music.js");
      await initMusicPlayer(client);
      musicReady = true;
    } catch (error) {
      console.warn(
        "Music player nonaktif (dependency musik belum terpasang / gagal init):",
        error.message
      );
    }
  }

  if (!NOTIFY_CHANNEL_ID) {
    console.warn("CHANNEL_ID is not set.");
    return;
  }

  try {
    const channel = await client.channels.fetch(NOTIFY_CHANNEL_ID);
    if (channel) {
      await channel.send(`${BOT_NAME} is online and ready.`);
    }
  } catch (error) {
    console.error("Failed to send startup notification:", error.message);
  }
});

// ==================== HOSTING DISK MAINTENANCE ====================

const MAINTENANCE_INTERVAL_MS =
  parseInt(process.env.MAINTENANCE_INTERVAL_MS, 10) || 60 * 60 * 1000;

client.once("clientReady", () => {
  runMaintenance(client).catch((error) =>
    console.error("runMaintenance error:", error.message)
  );

  setInterval(() => {
    runMaintenance(client).catch((error) =>
      console.error("runMaintenance error:", error.message)
    );
  }, MAINTENANCE_INTERVAL_MS);
});

// ==================== WATCHDOG ====================

const HEALTHCHECK_INTERVAL_MS =
  parseInt(process.env.HEALTHCHECK_INTERVAL_MS, 10) || 5 * 60 * 1000;

const HEALTHCHECK_TIMEOUT_MS =
  parseInt(process.env.HEALTHCHECK_TIMEOUT_MS, 10) || 15 * 1000;

const HEALTHCHECK_MAX_FAILURES =
  parseInt(process.env.HEALTHCHECK_MAX_FAILURES, 10) || 3;

let consecutiveHealthFailures = 0;
let healthCheckInFlight = false;

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

async function runHealthCheck() {
  if (healthCheckInFlight) return;
  healthCheckInFlight = true;

  try {
    await withTimeout(client.user.fetch(), HEALTHCHECK_TIMEOUT_MS, "Health check");

    if (consecutiveHealthFailures > 0) {
      console.log("Discord connection recovered after previous failures.");
    }
    consecutiveHealthFailures = 0;
  } catch (error) {
    consecutiveHealthFailures += 1;

    console.error(
      `Discord health check failed (${consecutiveHealthFailures}/${HEALTHCHECK_MAX_FAILURES}):`,
      error.message
    );

    if (consecutiveHealthFailures >= HEALTHCHECK_MAX_FAILURES) {
      console.error("Discord connection appears zombied. Forcing restart...");
      process.exit(1);
    }
  } finally {
    healthCheckInFlight = false;
  }
}

client.once("clientReady", () => {
  setInterval(runHealthCheck, HEALTHCHECK_INTERVAL_MS);
});

// ==================== CHANNEL TRANSCRIPT LOGGING ====================

const trimmedChannels = new Set();

function recordChannelHistory(msg) {
  if (!CHANNEL_LOG_ENABLED) return;
  if (!msg.guild) return;
  if (!msg.content?.trim()) return;

  logChannelMessage({
    guildId: msg.guild.id,
    channelId: msg.channel.id,
    messageId: msg.id,
    authorId: msg.author.id,
    authorName: msg.member?.displayName || msg.author.username,
    isBot: msg.author.bot,
    content: msg.content,
    replyToMessageId: msg.reference?.messageId || null,
    createdAt: msg.createdAt,
  })
    .then(() => {
      if (trimmedChannels.has(msg.channel.id)) return;
      trimmedChannels.add(msg.channel.id);
      return trimChannelLog(msg.channel.id, CHANNEL_LOG_RETAIN_COUNT);
    })
    .catch((error) => {
      console.error("Channel log error:", error.message);
    });
}

// ==================== MESSAGE HANDLER ====================

client.on("messageCreate", async (msg) => {
  recordChannelHistory(msg);

  if (msg.author.bot) return;

  const content = msg.content.trim();
  const hasAttachmentsOrRef =
    (msg.attachments?.size || 0) > 0 || Boolean(msg.reference?.messageId);

  maybeSpawnCharacter(msg).catch((error) =>
    console.error("maybeSpawnCharacter error:", error.message)
  );

  recordPassiveMessage(msg).catch((error) => {
    console.error("recordPassiveMessage error:", error.message);
  });

  try {
    // ---- Direct @mention trigger (awal, tengah, maupun akhir kalimat) ----
    if (ALLOW_MENTION_TRIGGER && client.user && msg.mentions?.users?.has(client.user.id)) {
      const mentionGlobalRegex = new RegExp(`<@!?${client.user.id}>`, "g");
      const prompt = content.replace(mentionGlobalRegex, "").replace(/\s+/g, " ").trim();
      if (!prompt && !hasAttachmentsOrRef) {
        await msg.reply(
          "Iya, kenapa? Langsung tulis pesan atau kirim gambar/file setelah tag aku ya."
        );
        return;
      }
      await handleAiCommand(client, msg, prompt);
      return;
    }

    // ---- lyrics ----
    const lyricsCommand = `${PREFIX}${COMMANDS.lyrics}`;
    if (commandMatches(content, lyricsCommand)) {
      await handleLyricsCommand(msg, PREFIX, COMMANDS.lyrics, BOT_NAME);
      return;
    }

    // ---- ai ----
    const aiCommand = `${PREFIX}${COMMANDS.ai}`;
    if (commandMatches(content, aiCommand)) {
      const prompt = content.slice(aiCommand.length).trim();

      if (!prompt && !hasAttachmentsOrRef) {
        await msg.reply(
          `Tulis pertanyaan atau lampirkan gambar/file setelah ${aiCommand} ya.`
        );
        return;
      }

      await handleAiCommand(client, msg, prompt);
      return;
    }

    // ---- tldr ----
    const tldrCommand = `${PREFIX}${COMMANDS.tldr}`;
    if (commandMatches(content, tldrCommand)) {
      const rawArgs = content.slice(tldrCommand.length).trim();
      await handleTldrCommand(msg, rawArgs);
      return;
    }

    // ---- tongkrongan features ----
    const quoteCommand = `${PREFIX}${COMMANDS.quote || "quote"}`;
    if (commandMatches(content, quoteCommand)) {
      const rawArgs = content.slice(quoteCommand.length).trim();
      await handleQuoteCommand(msg, rawArgs);
      return;
    }

    const roastCommand = `${PREFIX}${COMMANDS.roast || "roast"}`;
    if (commandMatches(content, roastCommand)) {
      await handleRoastCommand(msg);
      return;
    }

    const shipCommand = `${PREFIX}${COMMANDS.ship || "ship"}`;
    if (commandMatches(content, shipCommand)) {
      await handleShipCommand(msg);
      return;
    }

    const siapaCommand = `${PREFIX}${COMMANDS.siapa || "siapa"}`;
    if (commandMatches(content, siapaCommand)) {
      const rawArgs = content.slice(siapaCommand.length).trim();
      await handleSiapaCommand(msg, rawArgs);
      return;
    }

    const topikCommand = `${PREFIX}${COMMANDS.topik || "topik"}`;
    if (commandMatches(content, topikCommand)) {
      const rawArgs = content.slice(topikCommand.length).trim();
      await handleTopikCommand(msg, rawArgs);
      return;
    }

    // ---- history ----
    const historyCommand = `${PREFIX}${COMMANDS.history}`;
    if (commandMatches(content, historyCommand)) {
      await handleHistoryCommand(msg);
      return;
    }

    // ---- clearhistory ----
    const clearHistoryCommand = `${PREFIX}${COMMANDS.clearHistory}`;
    if (commandMatches(content, clearHistoryCommand)) {
      await handleClearHistoryCommand(msg);
      return;
    }

    // ---- stats ----
    const statsCommand = `${PREFIX}${COMMANDS.stats}`;
    if (commandMatches(content, statsCommand)) {
      await handleStatsCommand(msg);
      return;
    }

    // ---- help ----
    const helpCommand = `${PREFIX}${COMMANDS.help}`;
    if (commandMatches(content, helpCommand)) {
      await handleHelpCommand(msg);
      return;
    }

    // ---- ping ----
    const pingCommand = `${PREFIX}${COMMANDS.ping}`;
    if (commandMatches(content, pingCommand)) {
      await handlePingCommand(msg);
      return;
    }

    // ---- profil ----
    const profilCommand = `${PREFIX}${COMMANDS.profil}`;
    if (commandMatches(content, profilCommand)) {
      await handleProfilCommand(msg);
      return;
    }

    // ---- setnickname ----
    const setNicknameCommand = `${PREFIX}${COMMANDS.setNickname}`;
    if (commandMatches(content, setNicknameCommand)) {
      const rawArgs = content.slice(setNicknameCommand.length).trim();
      await handleSetNicknameCommand(msg, rawArgs);
      return;
    }

    // ---- resetcompanion ----
    const resetCompanionCommand = `${PREFIX}${COMMANDS.resetcompanion}`;
    if (commandMatches(content, resetCompanionCommand)) {
      await handleResetCompanionCommand(msg);
      return;
    }

    // ---- claim ----
    const claimCommand = `${PREFIX}${COMMANDS.claim}`;
    if (commandMatches(content, claimCommand)) {
      await handleClaimCommand(msg);
      return;
    }

    // ---- koleksi ----
    const koleksiCommand = `${PREFIX}${COMMANDS.koleksi}`;
    if (commandMatches(content, koleksiCommand)) {
      const rawArgs = content.slice(koleksiCommand.length).trim();
      await handleKoleksiCommand(msg, rawArgs);
      return;
    }

    // ---- favorite ----
    const favoriteCommand = `${PREFIX}${COMMANDS.favorite}`;
    if (commandMatches(content, favoriteCommand)) {
      const rawArgs = content.slice(favoriteCommand.length).trim();
      await handleFavoriteCommand(msg, rawArgs);
      return;
    }

    // ---- trade ----
    const tradeCommand = `${PREFIX}${COMMANDS.trade}`;
    if (commandMatches(content, tradeCommand)) {
      const rawArgs = content.slice(tradeCommand.length).trim();
      await handleTradeCommand(msg, rawArgs);
      return;
    }

    // ---- topcard ----
    const topCardCommand = `${PREFIX}${COMMANDS.topcard}`;
    if (commandMatches(content, topCardCommand)) {
      await handleTopCardCommand(msg);
      return;
    }

    // ---- setspawnchannel ----
    const setSpawnChannelCommand = `${PREFIX}${COMMANDS.setSpawnChannel}`;
    if (commandMatches(content, setSpawnChannelCommand)) {
      await handleSetSpawnChannelCommand(msg);
      return;
    }

    // ---- diskusage ----
    const diskUsageCommand = `${PREFIX}${COMMANDS.diskusage}`;
    if (commandMatches(content, diskUsageCommand)) {
      await handleDiskUsageCommand(msg);
      return;
    }

    // ---- usage ----
    const usageCommand = `${PREFIX}${COMMANDS.usage}`;
    if (commandMatches(content, usageCommand)) {
      const rawArgs = content.slice(usageCommand.length).trim();
      await handleUsageCommand(msg, rawArgs);
      return;
    }

    // ---- admincard ----
    const adminCardCommand = `${PREFIX}${COMMANDS.admincard}`;
    if (commandMatches(content, adminCardCommand)) {
      const rawArgs = content.slice(adminCardCommand.length).trim();
      await handleAdminCardCommand(msg, rawArgs);
      return;
    }

    // ---- music commands ----
    if (MUSIC_ENABLED) {
      const musicCmdList = [
        { key: "play", fn: (args) => musicHandlers.handlePlayCommand(client, msg, args) },
        { key: "skip", fn: () => musicHandlers.handleSkipCommand(msg) },
        { key: "stop", fn: () => musicHandlers.handleStopCommand(msg) },
        { key: "pause", fn: () => musicHandlers.handlePauseCommand(msg) },
        { key: "resume", fn: () => musicHandlers.handleResumeCommand(msg) },
        { key: "queue", fn: () => musicHandlers.handleQueueCommand(msg) },
        { key: "np", fn: () => musicHandlers.handleNowPlayingCommand(msg) },
        { key: "volume", fn: (args) => musicHandlers.handleVolumeCommand(msg, args) },
        { key: "loop", fn: (args) => musicHandlers.handleLoopCommand(msg, args) },
        { key: "shuffle", fn: () => musicHandlers.handleShuffleCommand(msg) },
        { key: "leave", fn: () => musicHandlers.handleLeaveCommand(msg) },
      ];

      for (const item of musicCmdList) {
        const fullCmd = `${PREFIX}${COMMANDS[item.key]}`;
        if (commandMatches(content, fullCmd)) {
          if (!musicReady || !musicHandlers) {
            await msg.reply(
              "Fitur musik belum aktif karena library audio (`discord-player`, `@discord-player/extractor`, `discord-player-youtubei`, `youtube-dl-exec`) belum terpasang."
            );
            return;
          }
          const rawArgs = content.slice(fullCmd.length).trim();
          await item.fn(rawArgs);
          return;
        }
      }
    }

    // ---- Organic auto chime-in (hanya jika pesan bukan command) ----
    maybeAutoChime(client, msg).catch((error) => {
      console.error("maybeAutoChime error:", error.message);
    });
  } catch (error) {
    console.error(`Command "${content}" failed:`, error);

    await msg
      .reply("Something went wrong processing this command. Please try again shortly.")
      .catch(() => {});
  }
});

// ==================== GRACEFUL SHUTDOWN ====================

async function shutdown(signal) {
  console.log(`\nReceived ${signal}. Shutting down ${BOT_NAME}...`);
  try {
    stopReminderWorker();
    client.destroy();
    await closeDB();
  } catch (error) {
    console.error("Error during shutdown:", error.message);
  }
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

// ==================== START ====================

(async () => {
  try {
    await initDB();
    await client.login(DISCORD_TOKEN);
  } catch (error) {
    console.error("Failed to start the bot:", error);
    process.exit(1);
  }
})();