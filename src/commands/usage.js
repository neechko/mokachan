import { EmbedBuilder } from "discord.js";
import { BOT_NAME, OWNER_ID, PREFIX, COMMANDS } from "../config.js";
import {
  getTodayTokenUsage,
  getTokenUsageStats,
  getTokenUsageByModel,
  getTopTokenUsers,
  pruneTokenUsage,
} from "../database.js";

// PostgreSQL returns NUMERIC as string to avoid precision loss.
// Convert to number before formatting.
function formatNumber(num) {
  const n = Number(num);
  if (!n) return "0";
  return n.toLocaleString();
}

function formatCost(costUsd) {
  const num = Number(costUsd);
  if (!num || num === 0) return "-";
  if (num < 0.01) return `$${num.toFixed(6)}`;
  return `$${num.toFixed(4)}`;
}

export async function handleUsageCommand(msg, rawArgs = null) {
  // Owner-only kalau OWNER_ID diset
  if (OWNER_ID && msg.author.id !== OWNER_ID) {
    return msg.reply("Command ini hanya untuk owner bot.");
  }

  const argText =
    typeof rawArgs === "string"
      ? rawArgs.trim()
      : msg.content.trim().split(/\s+/).slice(1).join(" ");

  const args = argText ? argText.split(/\s+/) : [];
  const subcommand = args[0]?.toLowerCase() || "today";
  const usageCmd = `${PREFIX}${COMMANDS.usage}`;

  if (subcommand === "today") {
    const today = await getTodayTokenUsage(null);

    const embed = new EmbedBuilder()
      .setTitle(`${BOT_NAME} — Today's Token Usage`)
      .setColor(0x5865f2)
      .addFields(
        {
          name: "Requests",
          value: formatNumber(today.request_count),
          inline: true,
        },
        {
          name: "Prompt Tokens",
          value: formatNumber(today.prompt_tokens),
          inline: true,
        },
        {
          name: "Completion Tokens",
          value: formatNumber(today.completion_tokens),
          inline: true,
        },
        {
          name: "Total Tokens",
          value: `**${formatNumber(today.total_tokens)}**`,
          inline: true,
        },
        {
          name: "Estimated Cost",
          value: `**${formatCost(today.cost_usd)}**`,
          inline: true,
        }
      )
      .setFooter({ text: `Use \`${usageCmd} week\` or \`${usageCmd} month\` for more` })
      .setTimestamp();

    return msg.reply({ embeds: [embed] });
  }

  if (subcommand === "week" || subcommand === "month") {
    const days = subcommand === "week" ? 7 : 30;
    const stats = await getTokenUsageStats(null, days);
    const byModel = await getTokenUsageByModel(null, days);

    const totalTokens = stats.reduce((sum, row) => sum + Number(row.total_tokens), 0);
    const totalCost = stats.reduce((sum, row) => sum + Number(row.total_cost_usd), 0);
    const totalRequests = stats.reduce((sum, row) => sum + Number(row.request_count), 0);

    const dailyBreakdown = stats
      .slice(0, 10)
      .map(
        (row) =>
          `\`${row.date}\`: ${formatNumber(row.total_tokens)} tokens (${formatCost(row.total_cost_usd)})`
      )
      .join("\n");

    const modelBreakdown = byModel
      .slice(0, 5)
      .map(
        (row) =>
          `**${row.model}**: ${formatNumber(row.total_tokens)} tokens (${formatCost(row.total_cost_usd)})`
      )
      .join("\n");

    const embed = new EmbedBuilder()
      .setTitle(`${BOT_NAME} — ${subcommand === "week" ? "Weekly" : "Monthly"} Token Usage`)
      .setColor(0x5865f2)
      .addFields(
        {
          name: "Summary",
          value: [
            `Total requests: **${formatNumber(totalRequests)}**`,
            `Total tokens: **${formatNumber(totalTokens)}**`,
            `Estimated cost: **${formatCost(totalCost)}**`,
          ].join("\n"),
        },
        {
          name: "Daily Breakdown",
          value: dailyBreakdown || "No data yet",
        },
        {
          name: "By Model",
          value: modelBreakdown || "No data yet",
        }
      )
      .setTimestamp();

    return msg.reply({ embeds: [embed] });
  }

  if (subcommand === "users") {
    const topUsers = await getTopTokenUsers(7, 10);

    const userList = topUsers
      .map(
        (row, idx) =>
          `**${idx + 1}.** <@${row.user_id}>: ${formatNumber(row.total_tokens)} tokens (${formatCost(row.total_cost_usd)})`
      )
      .join("\n");

    const embed = new EmbedBuilder()
      .setTitle(`${BOT_NAME} — Top Token Users (7 days)`)
      .setColor(0x5865f2)
      .setDescription(userList || "No data yet")
      .setTimestamp();

    return msg.reply({ embeds: [embed] });
  }

  if (subcommand === "prune") {
    const deleted = await pruneTokenUsage(30);
    return msg.reply(`Pruned ${deleted} old token usage records (>30 days).`);
  }

  return msg.reply(
    `Usage: \`${usageCmd} [today|week|month|users|prune]\`\n` +
      "- `today` — today's usage\n" +
      "- `week` — last 7 days breakdown\n" +
      "- `month` — last 30 days breakdown\n" +
      "- `users` — top 10 users (owner only)\n" +
      "- `prune` — delete records older than 30 days (owner only)"
  );
}