import discordjs from "discord.js";
const { EmbedBuilder } = discordjs;

import { BOT_NAME, PREFIX, COMMANDS } from "../config.js";
import {
  getCompanionProfile,
  getCompanionPublicProfile,
} from "../companion.js";
import {
  getFavoriteCard,
  getUserCollectionCount,
} from "../database.js";
import { RARITY_LABEL } from "../rarity.js";

function truncateEmbedValue(text, maxLength = 1024) {
  if (!text) return "(empty)";
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + "...";
}

function isValidImageUrl(url) {
  return typeof url === "string" && /^https?:\/\/\S+/i.test(url.trim());
}

export async function handleProfilCommand(msg) {
  const targetUser = msg.mentions.users.first() || msg.author;
  const isSelf = targetUser.id === msg.author.id;

  const [profile, favCard, totalCards] = await Promise.all([
    isSelf
      ? getCompanionProfile(targetUser.id)
      : getCompanionPublicProfile(targetUser.id),
    getFavoriteCard(targetUser.id),
    getUserCollectionCount(targetUser.id),
  ]);

  if (!profile && totalCards === 0) {
    return msg.reply(
      `${targetUser.username} has never chatted with ${BOT_NAME} yet, so there's nothing to show.`
    );
  }

  const relationship = profile?.relationship;

  const relationshipText =
    profile?.relationshipText ||
    (relationship
      ? `**Level ${relationship.level} — ${relationship.stageLabel}**`
      : "Relationship data is not available yet.");

  const factsText = profile?.facts?.length
    ? profile.facts.map((f) => `- ${f}`).join("\n")
    : "(no notes yet)";

  const favText = favCard
    ? `**${favCard.name}** ${RARITY_LABEL[favCard.rarity] || "[Common]"} — *${favCard.series || "Unknown"}* (\`#${favCard.id}\`)`
    : isSelf
    ? `(belum dipasang — ketik \`${PREFIX}${COMMANDS.favorite} #ID\`)`
    : "(belum dipasang)";

  const embed = new EmbedBuilder()
    .setTitle(
      isSelf
        ? `Your relationship with ${BOT_NAME}`
        : `${targetUser.username}'s relationship with ${BOT_NAME}`
    )
    .setDescription(truncateEmbedValue(relationshipText, 4096))
    .addFields(
      {
        name: "Nickname",
        value: profile?.nickname || "(none yet)",
        inline: true,
      },
      {
        name: "Interactions",
        value: String(profile?.interaction_count ?? 0),
        inline: true,
      },
      {
        name: "Koleksi Kartu",
        value: `${totalCards} kartu`,
        inline: true,
      },
      {
        name: "Kartu Favorit",
        value: truncateEmbedValue(favText),
      },
      {
        name: "What's remembered",
        value: truncateEmbedValue(factsText),
      }
    )
    .setColor(0xff69b4)
    .setFooter({ text: BOT_NAME })
    .setTimestamp();

  if (favCard && isValidImageUrl(favCard.image_url)) {
    embed.setThumbnail(favCard.image_url.trim());
  }

  return msg.reply({ embeds: [embed] });
}