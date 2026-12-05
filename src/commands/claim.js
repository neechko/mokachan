import discordjs from "discord.js";
const { EmbedBuilder } = discordjs;
import {
  BOT_NAME,
  PREFIX,
  COMMANDS,
  CHARACTER_SPAWN_TIMEOUT_MS,
} from "../config.js";
import { claimActiveCharacter } from "../database.js";
import { RARITY_LABEL } from "../rarity.js";
import { getSpawnChannelId } from "../characterSpawn.js";

function isValidImageUrl(url) {
  return typeof url === "string" && /^https?:\/\/\S+/i.test(url.trim());
}

export async function handleClaimCommand(msg) {
  const spawnChannelId = await getSpawnChannelId();

  if (!spawnChannelId) {
    return msg.reply(
      `Channel spawn belum diatur admin (\`${PREFIX}${COMMANDS.setSpawnChannel}\`).`
    );
  }

  const spawn = await claimActiveCharacter(
    spawnChannelId,
    msg.author.id,
    CHARACTER_SPAWN_TIMEOUT_MS
  );

  if (!spawn) {
    return msg.reply(
      "Lagi nggak ada karakter yang spawn. Tunggu kemunculan berikutnya ya!"
    );
  }

  if (spawn.expired) {
    return msg.reply(
      `Yah telat, **${spawn.name}** barusan kabur karena kelamaan nggak diklaim!`
    );
  }

  const label = RARITY_LABEL[spawn.rarity] || "[Common]";

  const embed = new EmbedBuilder()
    .setTitle("Claimed!")
    .setDescription(
      `**${msg.author.username}** berhasil ngeklaim **${spawn.name}** ${label}\n` +
        `From: *${spawn.series || "Unknown Series"}*`
    )
    .setColor(0x2ecc71)
    .setFooter({
      text: `${BOT_NAME} • Cek di ${PREFIX}${COMMANDS.koleksi}`,
    })
    .setTimestamp();

  if (isValidImageUrl(spawn.image_url)) {
    embed.setImage(spawn.image_url.trim());
  }

  return msg.reply({ embeds: [embed] });
}