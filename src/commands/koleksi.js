import discordjs from "discord.js";
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = discordjs;
import { BOT_NAME, PREFIX, COMMANDS } from "../config.js";
import {
  getUserCollection,
  getUserCollectionCount,
  getFavoriteCard,
} from "../database.js";
import { RARITY_LABEL } from "../rarity.js";

const PAGE_TIMEOUT_MS = 90 * 1000;
const VALID_RARITIES = ["legendary", "epic", "rare", "common"];

const RARITY_COLOR = {
  Legendary: 0xf39c12,
  Epic: 0x9b59b6,
  Rare: 0x3498db,
  Common: 0xf1c40f,
};

function isValidImageUrl(url) {
  return typeof url === "string" && /^https?:\/\/\S+/i.test(url.trim());
}

function parseRarityArg(rawArgs) {
  const tokens = String(rawArgs || "")
    .replace(/<@!?\d+>/g, "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return tokens.find((t) => VALID_RARITIES.includes(t)) || null;
}

function buildPageEmbed(
  character,
  index,
  total,
  totalAllCards,
  username,
  rarityFilter,
  favoriteId
) {
  const rarity = character.rarity || "Common";
  const label = RARITY_LABEL[rarity] || "[Common]";
  const color = RARITY_COLOR[rarity] || 0xf1c40f;
  const isFav = favoriteId && Number(favoriteId) === Number(character.id);
  const favBadge = isFav ? " ⭐ **Favorit**" : "";

  const filterNote = rarityFilter
    ? ` (Filter: ${rarityFilter[0].toUpperCase()}${rarityFilter.slice(1)})`
    : "";

  const embed = new EmbedBuilder()
    .setTitle(`Koleksi Karakter ${username}${filterNote}`)
    .setDescription(
      `**${character.name}** ${label}${favBadge}\n` +
        `From: *${character.series || "Unknown Series"}*\n` +
        `Card ID: \`#${character.id}\` • Source: \`${character.source || "unknown"}\``
    )
    .setColor(color)
    .setFooter({
      text: `${BOT_NAME} • Kartu ${index + 1} dari ${total} (Total koleksi: ${totalAllCards})`,
    })
    .setTimestamp();

  if (isValidImageUrl(character.image_url)) {
    embed.setImage(character.image_url.trim());
  }

  return embed;
}

function buildRow(index, total, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("koleksi_first")
      .setLabel("<<")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || index === 0),
    new ButtonBuilder()
      .setCustomId("koleksi_prev")
      .setLabel("Previous")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || index === 0),
    new ButtonBuilder()
      .setCustomId("koleksi_next")
      .setLabel("Next")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || index === total - 1),
    new ButtonBuilder()
      .setCustomId("koleksi_last")
      .setLabel(">>")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || index === total - 1)
  );
}

export async function handleKoleksiCommand(msg, rawArgs = "") {
  const targetUser = msg.mentions.users.first() || msg.author;
  const isSelf = targetUser.id === msg.author.id;
  const rarityFilter = parseRarityArg(rawArgs);

  const [rows, totalAllCards, favCard] = await Promise.all([
    getUserCollection(targetUser.id, 100, rarityFilter),
    getUserCollectionCount(targetUser.id),
    getFavoriteCard(targetUser.id),
  ]);

  if (!rows.length) {
    if (rarityFilter) {
      return msg.reply(
        `${isSelf ? "Kamu" : targetUser.username} belum punya kartu dengan rarity **${rarityFilter}**.`
      );
    }
    return msg.reply(
      isSelf
        ? `Koleksi kamu masih kosong. Tunggu karakter muncul lalu ketik \`${PREFIX}${COMMANDS.claim}\`!`
        : `Koleksi **${targetUser.username}** masih kosong.`
    );
  }

  let index = 0;
  const favoriteId = favCard?.id || null;

  const sentMessage = await msg.reply({
    embeds: [
      buildPageEmbed(
        rows[index],
        index,
        rows.length,
        totalAllCards,
        targetUser.username,
        rarityFilter,
        favoriteId
      ),
    ],
    components: rows.length > 1 ? [buildRow(index, rows.length)] : [],
  });

  if (rows.length <= 1) return;

  const collector = sentMessage.createMessageComponentCollector({
    time: PAGE_TIMEOUT_MS,
  });

  collector.on("collect", async (interaction) => {
    if (interaction.user.id !== msg.author.id) {
      return interaction.reply({
        content: `Ini tampilan koleksi milik **${msg.author.username}**. Ketik \`${PREFIX}${COMMANDS.koleksi}\` buat buka punyamu sendiri.`,
        ephemeral: true,
      });
    }

    if (interaction.customId === "koleksi_first") {
      index = 0;
    } else if (interaction.customId === "koleksi_prev" && index > 0) {
      index -= 1;
    } else if (interaction.customId === "koleksi_next" && index < rows.length - 1) {
      index += 1;
    } else if (interaction.customId === "koleksi_last") {
      index = rows.length - 1;
    }

    await interaction.update({
      embeds: [
        buildPageEmbed(
          rows[index],
          index,
          rows.length,
          totalAllCards,
          targetUser.username,
          rarityFilter,
          favoriteId
        ),
      ],
      components: [buildRow(index, rows.length)],
    });
  });

  collector.on("end", async () => {
    try {
      await sentMessage.edit({
        components: [buildRow(index, rows.length, true)],
      });
    } catch {
      // Abaikan kalau pesan sudah dihapus
    }
  });
}