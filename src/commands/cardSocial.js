// ==================== SOCIAL CARD FEATURES ====================
// Handles mfavorite, mtrade, and mtopcard.

import discordjs from "discord.js";
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = discordjs;
import { BOT_NAME, PREFIX, COMMANDS } from "../config.js";
import {
  findUserCard,
  setFavoriteCard,
  getFavoriteCard,
  tradeCardsAtomic,
  getTopCardCollectors,
} from "../database.js";
import { RARITY_LABEL } from "../rarity.js";

const TRADE_TIMEOUT_MS = 60 * 1000;

function isValidImageUrl(url) {
  return typeof url === "string" && /^https?:\/\/\S+/i.test(url.trim());
}

// ==================== mfavorite ====================

export async function handleFavoriteCommand(msg, rawArgs = "") {
  const input = String(rawArgs || "").trim();

  if (!input) {
    const current = await getFavoriteCard(msg.author.id);
    if (!current) {
      return msg.reply(
        `Kamu belum punya kartu favorit.\n` +
          `Cek ID kartumu di \`${PREFIX}${COMMANDS.koleksi}\`, lalu ketik \`${PREFIX}${COMMANDS.favorite} #ID\` atau \`${PREFIX}${COMMANDS.favorite} <nama karakter>\`.`
      );
    }

    const label = RARITY_LABEL[current.rarity] || "[Common]";
    const embed = new EmbedBuilder()
      .setTitle(`Kartu Favorit ${msg.author.username}`)
      .setDescription(
        `**${current.name}** ${label}\n` +
          `From: *${current.series || "Unknown Series"}*\n` +
          `Card ID: \`#${current.id}\``
      )
      .setColor(0xf1c40f)
      .setFooter({
        text: `${BOT_NAME} • Ketik ${PREFIX}${COMMANDS.favorite} clear untuk melepas`,
      });

    if (isValidImageUrl(current.image_url)) {
      embed.setImage(current.image_url.trim());
    }

    return msg.reply({ embeds: [embed] });
  }

  if (/^(clear|hapus|reset|none)$/i.test(input)) {
    await setFavoriteCard(msg.author.id, null);
    return msg.reply("Kartu favoritmu berhasil dilepas dari profil.");
  }

  const card = await findUserCard(msg.author.id, input);
  if (!card) {
    return msg.reply(
      `Kartu \`${input}\` nggak ketemu di koleksimu. Cek dulu daftar kartumu lewat \`${PREFIX}${COMMANDS.koleksi}\`.`
    );
  }

  const updated = await setFavoriteCard(msg.author.id, card.id);
  if (!updated) {
    return msg.reply("Gagal memasang kartu favorit. Coba lagi ya.");
  }

  const label = RARITY_LABEL[updated.rarity] || "[Common]";
  const embed = new EmbedBuilder()
    .setTitle("Kartu Favorit Dipasang!")
    .setDescription(
      `**${updated.name}** ${label} (\`#${updated.id}\`)\n` +
        `From: *${updated.series || "Unknown Series"}*\n\n` +
        `Sekarang kartu ini bakal tampil di \`${PREFIX}${COMMANDS.profil}\` kamu.`
    )
    .setColor(0xf1c40f)
    .setFooter({ text: BOT_NAME });

  if (isValidImageUrl(updated.image_url)) {
    embed.setThumbnail(updated.image_url.trim());
  }

  return msg.reply({ embeds: [embed] });
}

// ==================== mtrade ====================

function buildTradeRow(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("trade_accept")
      .setLabel("Terima Trade")
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId("trade_decline")
      .setLabel("Tolak / Batal")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

export async function handleTradeCommand(msg, rawArgs = "") {
  if (!msg.guild) {
    return msg.reply("Command trade cuma bisa dipakai di dalam server Discord.");
  }

  const targetUser = msg.mentions.users.first();
  if (!targetUser) {
    return msg.reply(
      `Tag teman yang mau diajak barter.\n` +
        `Contoh: \`${PREFIX}${COMMANDS.trade} @teman #12 | #34\` atau \`${PREFIX}${COMMANDS.trade} @teman Naruto | Sasuke\``
    );
  }

  if (targetUser.id === msg.author.id) {
    return msg.reply("Masa mau barter kartu sama diri sendiri?");
  }

  if (targetUser.bot) {
    return msg.reply("Bot nggak ikut main koleksi kartu.");
  }

  const withoutMention = String(rawArgs || "")
    .replace(/<@!?\d+>/g, "")
    .trim();

  const separator = withoutMention.includes("|")
    ? "|"
    : withoutMention.includes("/")
    ? "/"
    : null;

  if (!separator) {
    return msg.reply(
      `Pisahkan kartu kamu dan kartu temanmu pakai tanda \`|\`.\n` +
        `Contoh: \`${PREFIX}${COMMANDS.trade} @${targetUser.username} #12 | #34\``
    );
  }

  const [myQuery, theirQuery] = withoutMention
    .split(separator)
    .map((s) => s.trim());

  if (!myQuery || !theirQuery) {
    return msg.reply(
      `Format trade belum lengkap.\n` +
        `Contoh: \`${PREFIX}${COMMANDS.trade} @${targetUser.username} #12 | #34\``
    );
  }

  const [cardA, cardB] = await Promise.all([
    findUserCard(msg.author.id, myQuery),
    findUserCard(targetUser.id, theirQuery),
  ]);

  if (!cardA) {
    return msg.reply(
      `Kartu \`${myQuery}\` nggak ketemu di koleksimu. Cek ID/nama kartumu di \`${PREFIX}${COMMANDS.koleksi}\`.`
    );
  }

  if (!cardB) {
    return msg.reply(
      `Kartu \`${theirQuery}\` nggak ketemu di koleksi **${targetUser.username}**.`
    );
  }

  const labelA = RARITY_LABEL[cardA.rarity] || "[Common]";
  const labelB = RARITY_LABEL[cardB.rarity] || "[Common]";

  const proposalEmbed = new EmbedBuilder()
    .setTitle("Penawaran Barter Kartu")
    .setDescription(
      `**${msg.author.username}** mengajak barter dengan **${targetUser.username}**!\n\n` +
        `**${msg.author.username} memberikan:**\n` +
        `• **${cardA.name}** ${labelA} (\`#${cardA.id}\`) — *${cardA.series || "Unknown"}*\n\n` +
        `**${targetUser.username} memberikan:**\n` +
        `• **${cardB.name}** ${labelB} (\`#${cardB.id}\`) — *${cardB.series || "Unknown"}*\n\n` +
        `<@${targetUser.id}>, klik tombol di bawah dalam **60 detik** untuk konfirmasi.`
    )
    .setColor(0x3498db)
    .setFooter({ text: BOT_NAME })
    .setTimestamp();

  const sentMsg = await msg.reply({
    content: `<@${targetUser.id}>`,
    embeds: [proposalEmbed],
    components: [buildTradeRow(false)],
  });

  let resolved = false;

  const collector = sentMsg.createMessageComponentCollector({
    time: TRADE_TIMEOUT_MS,
  });

  collector.on("collect", async (interaction) => {
    if (interaction.customId === "trade_accept") {
      if (interaction.user.id !== targetUser.id) {
        return interaction.reply({
          content: `Cuma **${targetUser.username}** yang bisa menyetujui penawaran trade ini.`,
          ephemeral: true,
        });
      }

      try {
        await tradeCardsAtomic(
          msg.author.id,
          cardA.id,
          targetUser.id,
          cardB.id
        );

        resolved = true;
        collector.stop("accepted");

        const successEmbed = new EmbedBuilder()
          .setTitle("Trade Berhasil!")
          .setDescription(
            `Barter antara **${msg.author.username}** dan **${targetUser.username}** selesai!\n\n` +
              `• **${msg.author.username}** menerima **${cardB.name}** ${labelB} (\`#${cardB.id}\`)\n` +
              `• **${targetUser.username}** menerima **${cardA.name}** ${labelA} (\`#${cardA.id}\`)`
          )
          .setColor(0x2ecc71)
          .setFooter({ text: BOT_NAME })
          .setTimestamp();

        return interaction.update({
          content: "",
          embeds: [successEmbed],
          components: [buildTradeRow(true)],
        });
      } catch (error) {
        resolved = true;
        collector.stop("invalid");

        const failReason =
          error.message === "INVALID_OWNERSHIP"
            ? "Salah satu kartu sudah berpindah tangan sebelum trade disetujui."
            : "Terjadi kesalahan saat memproses trade.";

        const failEmbed = new EmbedBuilder()
          .setTitle("Trade Gagal")
          .setDescription(failReason)
          .setColor(0xe74c3c)
          .setFooter({ text: BOT_NAME });

        return interaction.update({
          content: "",
          embeds: [failEmbed],
          components: [buildTradeRow(true)],
        });
      }
    }

    if (interaction.customId === "trade_decline") {
      if (
        interaction.user.id !== targetUser.id &&
        interaction.user.id !== msg.author.id
      ) {
        return interaction.reply({
          content: "Kamu bukan pihak yang terlibat di trade ini.",
          ephemeral: true,
        });
      }

      resolved = true;
      collector.stop("declined");

      const actorName =
        interaction.user.id === msg.author.id
          ? `${msg.author.username} (dibatalkan)`
          : `${targetUser.username} (ditolak)`;

      const cancelEmbed = new EmbedBuilder()
        .setTitle("Trade Dibatalkan")
        .setDescription(`Penawaran barter dihentikan oleh **${actorName}**.`)
        .setColor(0xe74c3c)
        .setFooter({ text: BOT_NAME });

      return interaction.update({
        content: "",
        embeds: [cancelEmbed],
        components: [buildTradeRow(true)],
      });
    }
  });

  collector.on("end", async () => {
    if (resolved) return;

    const timeoutEmbed = new EmbedBuilder()
      .setTitle("Trade Kadaluarsa")
      .setDescription(
        `Penawaran barter antara **${msg.author.username}** dan **${targetUser.username}** habis waktu.`
      )
      .setColor(0x95a5a6)
      .setFooter({ text: BOT_NAME });

    await sentMsg
      .edit({
        content: "",
        embeds: [timeoutEmbed],
        components: [buildTradeRow(true)],
      })
      .catch(() => {});
  });
}

// ==================== mtopcard ====================

export async function handleTopCardCommand(msg) {
  const rows = await getTopCardCollectors(10);

  if (!rows.length) {
    return msg.reply("Belum ada satu pun member yang punya koleksi kartu.");
  }

  const medals = ["🥇", "🥈", "🥉"];

  const lines = await Promise.all(
    rows.map(async (row, idx) => {
      let displayName = `<@${row.user_id}>`;
      try {
        if (msg.guild) {
          const member = await msg.guild.members
            .fetch(row.user_id)
            .catch(() => null);
          if (member) displayName = member.displayName;
        }
        if (displayName.startsWith("<@")) {
          const user = await msg.client.users
            .fetch(row.user_id)
            .catch(() => null);
          if (user) displayName = user.username;
        }
      } catch {
        // Fallback ke mention ID
      }

      const rankBadge = medals[idx] || `**#${idx + 1}**`;
      const breakdown = [
        row.legendary_count > 0 ? `L:${row.legendary_count}` : null,
        row.epic_count > 0 ? `E:${row.epic_count}` : null,
        row.rare_count > 0 ? `R:${row.rare_count}` : null,
      ]
        .filter(Boolean)
        .join(" • ");

      const detail = breakdown ? ` (${breakdown})` : "";
      return `${rankBadge} **${displayName}** — **${row.total_cards}** kartu${detail}`;
    })
  );

  const embed = new EmbedBuilder()
    .setTitle("Leaderboard Kolektor Kartu")
    .setDescription(lines.join("\n"))
    .setColor(0xf39c12)
    .setFooter({
      text: `${BOT_NAME} • Cek koleksimu di ${PREFIX}${COMMANDS.koleksi}`,
    })
    .setTimestamp();

  return msg.reply({ embeds: [embed] });
}