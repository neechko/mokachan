// ==================== SERVER & CHANNEL CONTEXT BUILDER ====================
// Builds authoritative Discord server roster, channel metadata, member presence,
// and recent channel transcript context so the AI understands the live room.

import { BOT_NAME, CHANNEL_LOG_ENABLED, TRIM_CHARS } from "./config.js";
import { getChannelLog } from "./database.js";

export async function buildServerRosterContext(msg) {
  if (!msg?.guild) {
    return `
[SERVER ROSTER - UNAVAILABLE]
This conversation is in a Direct Message (DM), not inside a Discord server.`;
  }

  try {
    const guild = msg.guild;
    if (guild.members.cache.size < Math.min(guild.memberCount || 0, 50)) {
      await guild.members.fetch({ limit: 50 }).catch(() => {});
    }

    const lines = [];
    for (const member of guild.members.cache.values()) {
      if (lines.length >= 45) break;

      const displayName = member.displayName || member.user.username;
      const username = member.user.username;
      const tag = member.user.bot ? " [BOT]" : "";

      const topRoles = member.roles?.cache
        ?.filter((r) => r.name !== "@everyone")
        .sort((a, b) => b.position - a.position)
        .map((r) => r.name)
        .slice(0, 2);

      const roleText =
        topRoles && topRoles.length > 0 ? ` | role: ${topRoles.join(", ")}` : "";

      const activity = member.presence?.activities?.find(
        (a) => a.type !== 4 && a.name
      );
      const activityText = activity ? ` | aktivitas: ${activity.name}` : "";

      lines.push(`- ${displayName} (@${username})${tag}${roleText}${activityText}`);
    }

    const channelName = msg.channel?.name ? `#${msg.channel.name}` : "unknown-channel";
    const channelTopic = msg.channel?.topic
      ? ` — Topik: "${String(msg.channel.topic).slice(0, 140)}"`
      : "";

    return `
[SERVER ROSTER - AUTHORITATIVE]
Server: ${guild.name} (${guild.memberCount || lines.length} members)
Current Channel: ${channelName}${channelTopic}
Members:
${lines.length ? lines.join("\n") : "- (no cached members)"}`;
  } catch {
    return `
[SERVER ROSTER - UNAVAILABLE]
Could not load the server member list right now.`;
  }
}

export async function buildChannelContext(msg, limit = 24) {
  if (!CHANNEL_LOG_ENABLED || !msg?.guild || !msg?.channel?.id) {
    return "";
  }

  try {
    const rows = await getChannelLog(msg.channel.id, limit);
    if (!rows || !rows.length) return "";

    const byId = new Map();
    for (const r of rows) {
      if (r.message_id) byId.set(r.message_id, r);
    }

    const formatted = rows
      .filter((r) => r.message_id !== msg.id && r.content)
      .slice(-20)
      .map((r) => {
        const speaker = r.is_bot ? `${BOT_NAME} (you)` : r.author_name;
        const cleanText = String(r.content)
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, TRIM_CHARS);

        let replyMarker = "";
        if (r.reply_to_message_id && byId.has(r.reply_to_message_id)) {
          const parent = byId.get(r.reply_to_message_id);
          const parentName = parent.is_bot ? BOT_NAME : parent.author_name;
          replyMarker = ` [replying to ${parentName}]`;
        }

        return `${speaker}${replyMarker}: ${cleanText}`;
      });

    if (!formatted.length) return "";

    return `

[CHANNEL TRANSCRIPT - RECENT ROOM CHAT]
${formatted.join("\n")}`;
  } catch {
    return "";
  }
}