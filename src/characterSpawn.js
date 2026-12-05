// ==================== AUTOMATIC CHARACTER SPAWN ====================

import discordjs from "discord.js";
const { EmbedBuilder } = discordjs;
import {
  CHARACTER_SPAWN_INTERVAL_MS,
  CHARACTER_SPAWN_TIMEOUT_MS,
  DEFAULT_SPAWN_CHANNEL_ID,
  PREFIX,
  COMMANDS,
  BOT_NAME,
} from "./config.js";
import {
  getActiveSpawn,
  setSpawn,
  clearSpawn,
  touchSpawnTimer,
  getSetting,
} from "./database.js";
import { fetchRandomCharacterAnySource, RARITY_LABEL } from "./characterSource.js";

const spawnLocks = new Set();

let cachedSpawnChannelId = DEFAULT_SPAWN_CHANNEL_ID;
let cacheLoadedAt = 0;
const CACHE_TTL_MS = 30 * 1000;

const RARITY_COLOR = {
  Legendary: 0xf39c12,
  Epic: 0x9b59b6,
  Rare: 0x3498db,
  Common: 0x5865f2,
};

function isValidImageUrl(url) {
  return typeof url === "string" && /^https?:\/\/\S+/i.test(url.trim());
}

export function invalidateSpawnChannelCache() {
  cacheLoadedAt = 0;
}

export async function getSpawnChannelId() {
  const now = Date.now();
  if (now - cacheLoadedAt < CACHE_TTL_MS) {
    return cachedSpawnChannelId;
  }

  const stored = await getSetting("spawn_channel_id");
  cachedSpawnChannelId = stored || DEFAULT_SPAWN_CHANNEL_ID;
  cacheLoadedAt = now;

  return cachedSpawnChannelId;
}

function isTimedOut(spawnedAt) {
  if (!spawnedAt) return false;
  return Date.now() - new Date(spawnedAt).getTime() >= CHARACTER_SPAWN_TIMEOUT_MS;
}

function isDueForSpawn(lastSpawnAt) {
  if (!lastSpawnAt) return true;
  return Date.now() - new Date(lastSpawnAt).getTime() >= CHARACTER_SPAWN_INTERVAL_MS;
}

function buildSpawnEmbed(character) {
  const rarity = character.rarity || "Common";
  const label = RARITY_LABEL[rarity] || "[Common]";
  const color = RARITY_COLOR[rarity] || 0x5865f2;
  const timeoutMinutes = Math.max(1, Math.round(CHARACTER_SPAWN_TIMEOUT_MS / 60000));

  const embed = new EmbedBuilder()
    .setTitle("A character appeared!")
    .setDescription(
      `**${character.name}** ${label}\n` +
        `From: *${character.series || "Unknown Series"}*\n\n` +
        `Ketik \`${PREFIX}${COMMANDS.claim}\` dalam **${timeoutMinutes} menit** buat ngeklaim!`
    )
    .setColor(color)
    .setFooter({ text: `${BOT_NAME} • source: ${character.source || "unknown"}` })
    .setTimestamp();

  if (isValidImageUrl(character.image)) {
    embed.setImage(character.image.trim());
  }

  return embed;
}

export async function maybeSpawnCharacter(msg) {
  if (!msg.guild) return;

  const spawnChannelId = await getSpawnChannelId();
  if (!spawnChannelId) return;
  if (spawnLocks.has(spawnChannelId)) return;

  const existing = await getActiveSpawn(spawnChannelId);

  if (!existing) {
    await touchSpawnTimer(spawnChannelId);
    return;
  }

  if (existing.anilist_id) {
    if (isTimedOut(existing.spawned_at)) {
      await clearSpawn(spawnChannelId);
    }
    return;
  }

  if (!isDueForSpawn(existing.last_spawn_at)) return;

  spawnLocks.add(spawnChannelId);

  try {
    let character = null;
    // Coba maksimal 2 kali kalau karakter pertama belum punya gambar valid
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidate = await fetchRandomCharacterAnySource();
      if (!candidate || !candidate.name) continue;
      character = candidate;
      if (isValidImageUrl(candidate.image)) break;
    }

    if (!character) return;

    const targetChannel = await msg.client.channels
      .fetch(spawnChannelId)
      .catch(() => null);

    if (!targetChannel || !targetChannel.send) {
      console.error(
        "Official spawn channel not found or not accessible. Check `msetspawnchannel`."
      );
      return;
    }

    await setSpawn(spawnChannelId, character);
    await targetChannel.send({ embeds: [buildSpawnEmbed(character)] });
  } catch (error) {
    console.error("Character spawn failed:", error.message);
  } finally {
    spawnLocks.delete(spawnChannelId);
  }
}