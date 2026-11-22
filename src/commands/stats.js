import discordjs from "discord.js";
const { EmbedBuilder } = discordjs;
import { BOT_NAME } from "../config.js";
import { getModelStats } from "../database.js";

function makeBar(rate) {
  const safeRate = Number(rate) || 0;
  const filled = Math.max(0, Math.min(20, Math.round(safeRate / 5)));
  return "█".repeat(filled) + "░".repeat(20 - filled);
}

function formatRate(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num)) return "-";
  return `${num.toFixed(1)}%`;
}

export async function handleStatsCommand(msg) {
  const rows = await getModelStats();

  if (!rows.length) {
    return msg.reply("Belum ada data penggunaan AI.");
  }

  // Calculate overall totals
  const totalRequests = rows.reduce((sum, row) => sum + Number(row.total), 0);
  const totalSuccess = rows.reduce((sum, row) => sum + Number(row.sukses), 0);
  const overallRate = totalRequests > 0 ? (totalSuccess / totalRequests) * 100 : 0;

  const description = rows
    .map(
      (row) =>
        `**${row.model}**\n` +
        `[${makeBar(row.rate)}] ${formatRate(row.rate)}\n` +
        `Success: **${Number(row.sukses).toLocaleString()}** / Total: **${Number(row.total).toLocaleString()}**`
    )
    .join("\n\n");

  const embed = new EmbedBuilder()
    .setTitle(`${BOT_NAME} — AI Model Statistics`)
    .setColor(0x33cc33)
    .setDescription(description)
    .setFooter({
      text: `Overall: ${totalSuccess.toLocaleString()}/${totalRequests.toLocaleString()} requests (${overallRate.toFixed(1)}% success)`,
    })
    .setTimestamp();

  return msg.reply({ embeds: [embed] });
}