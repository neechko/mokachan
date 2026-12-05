import discordjs from "discord.js";
const { EmbedBuilder } = discordjs;
import {
  BOT_NAME,
  PREFIX,
  COMMANDS,
  ALLOW_MENTION_TRIGGER,
  MUSIC_ENABLED,
} from "../config.js";

export async function handleHelpCommand(msg) {
  const mentionHint = ALLOW_MENTION_TRIGGER
    ? ` atau tag **@${BOT_NAME}** langsung`
    : "";

  const fields = [
    {
      name: "AI & Obrolan Cerdas",
      value: [
        `• \`${PREFIX}${COMMANDS.ai} <pesan>\`${mentionHint} — Ngobrol, baca gambar/file lampiran, rangkum link URL, atau pasang pengingat.`,
        `• \`${PREFIX}${COMMANDS.tldr} [jumlah]\` — Rangkum 15–150 pesan terakhir di channel ini.`,
        `• \`${PREFIX}${COMMANDS.history}\` / \`${PREFIX}${COMMANDS.clearHistory}\` — Cek atau hapus riwayat chatmu dengan AI.`,
      ].join("\n"),
    },
    {
      name: "AI Tongkrongan & Hiburan",
      value: [
        `• \`${PREFIX}quote\` (reply pesan / \`@teman <teks>\` / \`random\`) — Bikin kartu kutipan estetik & simpan ke arsip server.`,
        `• \`${PREFIX}roast [@member]\` — AI roast bercandaan berdasarkan memori & gaya ketik asli.`,
        `• \`${PREFIX}ship @member1 [@member2]\` — Cek skor chemistry & dinamika dua member.`,
        `• \`${PREFIX}siapa <pertanyaan>\` — Detektif tongkrongan buat nebak member paling cocok.`,
        `• \`${PREFIX}topik [tema]\` — Lempar topik obrolan seru pas channel lagi sepi.`,
      ].join("\n"),
    },
    {
      name: "Profil & Companion",
      value: [
        `• \`${PREFIX}${COMMANDS.profil} [@member]\` — Lihat level relasi, catatan memori, dan kartu favorit.`,
        `• \`${PREFIX}${COMMANDS.setNickname} <nama>\` — Atur nama panggilanmu.`,
        `• \`${PREFIX}${COMMANDS.resetcompanion}\` — Reset memori relasimu dengan ${BOT_NAME}.`,
      ].join("\n"),
    },
    {
      name: "Gacha & Koleksi Kartu",
      value: [
        `• \`${PREFIX}${COMMANDS.claim}\` — Klaim karakter anime/game yang muncul di channel spawn.`,
        `• \`${PREFIX}${COMMANDS.koleksi} [@member] [rarity]\` — Lihat koleksi kartu (filter \`legendary\`, \`epic\`, \`rare\`, \`common\`).`,
        `• \`${PREFIX}${COMMANDS.favorite} <#ID | nama | clear>\` — Pasang atau lepas kartu favorit di profil.`,
        `• \`${PREFIX}${COMMANDS.trade} @teman <kartumu> | <kartunya>\` — Barter kartu antar member.`,
        `• \`${PREFIX}${COMMANDS.topcard}\` — Leaderboard kolektor kartu terbanyak.`,
        `• \`${PREFIX}${COMMANDS.setSpawnChannel}\` — Atur channel spawn resmi (Admin).`,
      ].join("\n"),
    },
    {
      name: "Utilitas & Statistik",
      value: [
        `• \`${PREFIX}${COMMANDS.lyrics} <judul lagu>\` — Cari lirik lagu.`,
        `• \`${PREFIX}${COMMANDS.usage} [hari | server | top]\` — Cek pemakaian token & estimasi biaya AI.`,
        `• \`${PREFIX}${COMMANDS.stats}\` / \`${PREFIX}${COMMANDS.ping}\` / \`${PREFIX}${COMMANDS.diskusage}\` — Cek status bot & database.`,
      ].join("\n"),
    },
  ];

  if (MUSIC_ENABLED) {
    fields.push({
      name: "Music Player",
      value: `\`${PREFIX}${COMMANDS.play}\`, \`${PREFIX}${COMMANDS.skip}\`, \`${PREFIX}${COMMANDS.pause}\`, \`${PREFIX}${COMMANDS.resume}\`, \`${PREFIX}${COMMANDS.queue}\`, \`${PREFIX}${COMMANDS.np}\`, \`${PREFIX}${COMMANDS.volume}\`, \`${PREFIX}${COMMANDS.loop}\`, \`${PREFIX}${COMMANDS.shuffle}\`, \`${PREFIX}${COMMANDS.stop}\`, \`${PREFIX}${COMMANDS.leave}\``,
    });
  }

  const embed = new EmbedBuilder()
    .setTitle(`Daftar Perintah ${BOT_NAME}`)
    .setDescription(
      `Prefix aktif: \`${PREFIX}\`. Kamu bisa lampirkan gambar atau file kode/log saat manggil AI.`
    )
    .addFields(fields)
    .setColor(0x5865f2)
    .setFooter({ text: BOT_NAME })
    .setTimestamp();

  return msg.reply({ embeds: [embed] });
}