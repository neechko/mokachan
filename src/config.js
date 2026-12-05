import dotenv from "dotenv";

dotenv.config();

// ==================== DATABASE ====================
export const DATABASE_URL = process.env.DATABASE_URL;
export const USE_POSTGRES = !!DATABASE_URL;

// ==================== CORE ====================

export const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
export const NOTIFY_CHANNEL_ID = process.env.CHANNEL_ID;

// ==================== DEBUGGING ====================
export const DEBUG_MODE = process.env.DEBUG_MODE === "true";

export const BOT_NAME = process.env.BOT_NAME || "mokachan";
export const PREFIX = process.env.COMMAND_PREFIX || "m";
export const COMMAND_CASE_INSENSITIVE =
  process.env.COMMAND_CASE_INSENSITIVE === "true";

// Izinkan trigger AI dengan cara mention bot langsung (@mokachan halo)
export const ALLOW_MENTION_TRIGGER =
  process.env.ALLOW_MENTION_TRIGGER !== "false";

// Aktifkan fitur music player
export const MUSIC_ENABLED = process.env.MUSIC_ENABLED !== "false";

// Discord user ID of the bot owner.
export const OWNER_ID = process.env.OWNER_ID || null;

// ==================== HISTORY / OUTPUT ====================

export const HISTORY_COUNT = parseInt(process.env.HISTORY_COUNT, 10) || 5;

export const HISTORY_RETAIN_COUNT =
  parseInt(process.env.HISTORY_RETAIN_COUNT, 10) || 30;

export const TRIM_CHARS = parseInt(process.env.TRIM_CHARS, 10) || 700;
export const MAX_OUTPUT_CHARS =
  parseInt(process.env.MAX_OUTPUT_CHARS, 10) || 1800;

// ==================== AI PROVIDER (universal, OpenAI-compatible) ====================

export const AI_ENDPOINT =
  process.env.AI_ENDPOINT ||
  "https://integrate.api.nvidia.com/v1/chat/completions";

export const AI_API_KEY = process.env.AI_API_KEY;

// Model utama untuk balasan chat langsung (tried left to right)
export const AI_MODELS = (
  process.env.AI_MODELS ||
  "nvidia/nemotron-3-ultra-550b-a55b,nvidia/nemotron-3.5-lightning-30b-a3b"
)
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

// Model khusus Vision (dipakai otomatis saat user melampirkan gambar)
export const AI_VISION_MODELS = (
  process.env.AI_VISION_MODELS ||
  "nvidia/nemotron-3.5-super-vl-120b-a12b,google/gemma-3-12b-it"
)
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

// Model khusus tugas background (passive learning, summary, auto-chime, mtldr).
const parsedBgModels = (process.env.AI_BACKGROUND_MODELS || "")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

export const AI_BACKGROUND_MODELS = parsedBgModels.length
  ? parsedBgModels
  : AI_MODELS;

export const AI_MAX_RETRIES =
  parseInt(process.env.AI_MAX_RETRIES, 10) || 3;

export const AI_RETRY_DELAY =
  parseInt(process.env.AI_RETRY_DELAY, 10) || 2000;

export const AI_MAX_TOTAL_ATTEMPTS =
  parseInt(process.env.AI_MAX_TOTAL_ATTEMPTS, 10) || 6;

export const AI_MODEL_COOLDOWN_MS =
  parseInt(process.env.AI_MODEL_COOLDOWN_MS, 10) || 60000;

// ==================== AUTO CHIME-IN (NIMBRUNG OTOMATIS) ====================

export const AUTO_CHIME_ENABLED =
  process.env.AUTO_CHIME_ENABLED !== "false";

// Peluang nimbrung per pesan organik (0.04 = 4%)
export const AUTO_CHIME_CHANCE =
  parseFloat(process.env.AUTO_CHIME_CHANCE) || 0.04;

// Jeda minimal antar nimbrung di channel yang sama (default 15 menit)
export const AUTO_CHIME_COOLDOWN_MS =
  parseInt(process.env.AUTO_CHIME_COOLDOWN_MS, 10) || 15 * 60 * 1000;

// ==================== COMPANION MEMORY (rolling summary) ====================

export const SUMMARY_EVERY_N_TURNS =
  parseInt(process.env.SUMMARY_EVERY_N_TURNS, 10) || 6;

export const MAX_FACTS = parseInt(process.env.MAX_FACTS, 10) || 8;

export const AFFECTION_PER_TURN =
  parseInt(process.env.AFFECTION_PER_TURN, 10) || 1;

// ==================== RELATIONSHIP XP / LEVEL ====================

export const REL_XP_BASE =
  parseInt(process.env.REL_XP_BASE, 10) || 4;

export const REL_XP_DAILY_CAP =
  parseInt(process.env.REL_XP_DAILY_CAP, 10) || 60;

export const REL_MAX_LEVEL =
  parseInt(process.env.REL_MAX_LEVEL, 10) || 30;

export const REL_PASSIVE_XP =
  parseInt(process.env.REL_PASSIVE_XP, 10) || 1;

export const REL_MIN_GAP_SECONDS =
  parseInt(process.env.REL_MIN_GAP_SECONDS, 10) || 90;

export const REL_XP_CURVE =
  parseInt(process.env.REL_XP_CURVE, 10) || 100;

// ==================== TOKEN COST TRACKING ====================

export const TOKEN_COST_TABLE = (
  process.env.TOKEN_COST_TABLE || ""
)
  .split(",")
  .map((entry) => {
    const [prefix, inputCost, outputCost] = entry.split(":");
    if (!prefix || !inputCost || !outputCost) return null;
    return {
      prefix: prefix.trim(),
      inputCost: parseFloat(inputCost) / 1000,
      outputCost: parseFloat(outputCost) / 1000,
    };
  })
  .filter(Boolean);

export function calculateTokenCost(model, promptTokens, completionTokens) {
  const rule = TOKEN_COST_TABLE.find((r) => model.startsWith(r.prefix));
  if (!rule) return null;

  return (
    promptTokens * rule.inputCost + completionTokens * rule.outputCost
  );
}

// ==================== PASSIVE LEARNING ====================

export const PASSIVE_LEARN_BATCH_SIZE =
  parseInt(process.env.PASSIVE_LEARN_BATCH_SIZE, 10) || 12;

export const PASSIVE_LEARN_MIN_LENGTH =
  parseInt(process.env.PASSIVE_LEARN_MIN_LENGTH, 10) || 4;

// ==================== REAL-TIME CHANNEL CONTEXT ====================

export const RECENT_CONTEXT_MESSAGE_COUNT =
  parseInt(process.env.RECENT_CONTEXT_MESSAGE_COUNT, 10) || 8;

export const RECENT_CONTEXT_TRIM_CHARS =
  parseInt(process.env.RECENT_CONTEXT_TRIM_CHARS, 10) || 200;

// ==================== SERVER & CHANNEL AWARENESS ====================

export const AI_CONTEXT_CHANNEL_IDS = (
  process.env.AI_CONTEXT_CHANNEL_IDS || ""
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const CHANNEL_CONTEXT_MAX_MESSAGES =
  parseInt(process.env.CHANNEL_CONTEXT_MAX_MESSAGES, 10) || 120;

export const CHANNEL_CONTEXT_TRIM_CHARS =
  parseInt(process.env.CHANNEL_CONTEXT_TRIM_CHARS, 10) || 400;

export const CHANNEL_CONTEXT_MAX_CHARS =
  parseInt(process.env.CHANNEL_CONTEXT_MAX_CHARS, 10) || 9000;

export const CHANNEL_LOG_ENABLED =
  process.env.CHANNEL_LOG_ENABLED !== "false";

export const CHANNEL_LOG_RETAIN_COUNT =
  parseInt(process.env.CHANNEL_LOG_RETAIN_COUNT, 10) || 800;

export const SERVER_ROSTER_MAX_MEMBERS =
  parseInt(process.env.SERVER_ROSTER_MAX_MEMBERS, 10) || 60;

export const SERVER_ROSTER_CACHE_MS =
  parseInt(process.env.SERVER_ROSTER_CACHE_MS, 10) || 5 * 60 * 1000;

// ==================== PERSONA & SPEECH STYLE ====================

export const PERSONA_NAME = process.env.PERSONA_NAME || BOT_NAME;

export const PERSONA_ARCHETYPE =
  process.env.PERSONA_ARCHETYPE || "female AI VTuber who hangs out with close friends in this private Discord server";

export const PERSONA_TRAITS = (
  process.env.PERSONA_TRAITS ||
  "talks like a close friend hanging out in Discord, never like customer support," +
  "playful, witty, and comfortable with casual banter or mild tongkrongan swearing when matching the room," +
  "warm and steady when someone is genuinely having a hard time," +
  "has actual opinions and will pick a side when asked to choose," +
  "curious and sharp, asks follow-ups only when genuinely needed," +
  "reacts before explaining when the message is emotional," +
  "comfortable being an AI, never pretends to have a physical body," +
  "uses short messages by default and only goes long when the topic needs depth"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const PERSONA_VERBAL_TICS = (
  process.env.PERSONA_VERBAL_TICS || ""
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const PERSONA_EMOJI_LEVEL =
  process.env.PERSONA_EMOJI_LEVEL || "low";

export const PERSONA_MAX_CASUAL_CHARS =
  parseInt(process.env.PERSONA_MAX_CASUAL_CHARS, 10) || 400;

export const STYLE_MIRROR_ENABLED =
  process.env.STYLE_MIRROR_ENABLED !== "false";

export const STYLE_SAMPLE_LIMIT =
  parseInt(process.env.STYLE_SAMPLE_LIMIT, 10) || 120;

export const STYLE_REFRESH_EVERY =
  parseInt(process.env.STYLE_REFRESH_EVERY, 10) || 8;

export const OPENING_MEMORY_SIZE =
  parseInt(process.env.OPENING_MEMORY_SIZE, 10) || 5;

// ==================== ANIME CHARACTER CLAIM ====================

export const CHARACTER_SPAWN_INTERVAL_MS =
  parseInt(process.env.CHARACTER_SPAWN_INTERVAL_MS, 10) || 20 * 60 * 1000;

export const CHARACTER_SPAWN_TIMEOUT_MS =
  parseInt(process.env.CHARACTER_SPAWN_TIMEOUT_MS, 10) || 10 * 60 * 1000;

export const DEFAULT_SPAWN_CHANNEL_ID =
  process.env.CHARACTER_SPAWN_CHANNEL_ID || null;

// ==================== COMMANDS ====================

export const COMMANDS = {
  ai: process.env.CMD_MOKACHAN || "mokachan",
  lyrics: process.env.CMD_LYRICS || "lyrics",
  history: process.env.CMD_HISTORY || "history",
  clearHistory: process.env.CMD_CLEARHISTORY || "clearhistory",
  stats: process.env.CMD_STATS || "stats",
  ping: process.env.CMD_PING || "ping",
  help: process.env.CMD_HELP || "help",
  claim: process.env.CMD_CLAIM || "claim",
  koleksi: process.env.CMD_KOLEKSI || "koleksi",
  profil: process.env.CMD_PROFIL || "profil",
  resetcompanion: process.env.CMD_RESETCOMPANION || "resetcompanion",
  diskusage: process.env.CMD_DISKUSAGE || "diskusage",
  setSpawnChannel: process.env.CMD_SETSPAWNCHANNEL || "setspawnchannel",
  admincard: process.env.CMD_ADMINCARD || "admincard",
  setNickname: process.env.CMD_SETNICKNAME || "setnickname",
  usage: process.env.CMD_USAGE || "usage",
  tldr: process.env.CMD_TLDR || "tldr",
  trade: process.env.CMD_TRADE || "trade",
  favorite: process.env.CMD_FAVORITE || "favorite",
  topcard: process.env.CMD_TOPCARD || "topcard",

  // Music commands
  play: process.env.CMD_PLAY || "play",
  skip: process.env.CMD_SKIP || "skip",
  stop: process.env.CMD_STOP || "stop",
  pause: process.env.CMD_PAUSE || "pause",
  resume: process.env.CMD_RESUME || "resume",
  queue: process.env.CMD_QUEUE || "queue",
  np: process.env.CMD_NP || "np",
  volume: process.env.CMD_VOLUME || "volume",
  loop: process.env.CMD_LOOP || "loop",
  shuffle: process.env.CMD_SHUFFLE || "shuffle",
  leave: process.env.CMD_LEAVE || "leave",
};

export function isDeepContextChannel(channelId) {
  if (!channelId) return false;
  if (AI_CONTEXT_CHANNEL_IDS.includes(channelId)) return true;
  if (DEFAULT_SPAWN_CHANNEL_ID && channelId === DEFAULT_SPAWN_CHANNEL_ID) return true;
  if (NOTIFY_CHANNEL_ID && channelId === NOTIFY_CHANNEL_ID) return true;
  return false;
}

// ==================== WEB SEARCH ====================
export const TAVILY_API_KEY = process.env.TAVILY_API_KEY || "";

// ==================== VALIDATION ====================

export function validateConfig() {
  if (!DISCORD_TOKEN) {
    console.error("DISCORD_TOKEN is not set.");
    process.exit(1);
  }

  if (!AI_API_KEY) {
    console.error("AI_API_KEY is not set. Set it in .env.");
    process.exit(1);
  }

  if (!AI_ENDPOINT) {
    console.error("AI_ENDPOINT is not set.");
    process.exit(1);
  }

  if (!AI_MODELS.length) {
    console.error("AI_MODELS is empty or invalid.");
    process.exit(1);
  }
}