// ==================== SERVER & CHANNEL AWARENESS ====================
// Gives the AI two things it previously had no access to:
//   1. A roster of who actually exists on this server.
//   2. A deep, persistent transcript of the channel, including the
//      bot's own messages, timestamps, author IDs, and reply links.
//
// Roster requires the privileged "Server Members Intent".
// Channel depth is boosted for registered context channels.

import {
  BOT_NAME,
  PREFIX,
  SERVER_ROSTER_MAX_MEMBERS,
  SERVER_ROSTER_CACHE_MS,
  CHANNEL_CONTEXT_MAX_MESSAGES,
  CHANNEL_CONTEXT_TRIM_CHARS,
  CHANNEL_CONTEXT_MAX_CHARS,
  RECENT_CONTEXT_MESSAGE_COUNT,
  RECENT_CONTEXT_TRIM_CHARS,
  isDeepContextChannel,
} from "./config.js";

import {
  getCompanionPublicInfo,
  getChannelLog,
} from "./database.js";

const rosterCache = new Map();

function safeParseFacts(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function relativeTime(date) {
  const ms = Date.now() - new Date(date).getTime();
  const min = Math.floor(ms / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}

function clock(date) {
  return new Date(date).toISOString().slice(0, 16).replace("T", " ");
}

// -------------------- SERVER ROSTER --------------------

async function fetchRoster(guild) {
  const cached = rosterCache.get(guild.id);
  if (cached && Date.now() - cached.at < SERVER_ROSTER_CACHE_MS) {
    return cached.members;
  }

  // Requires GatewayIntentBits.GuildMembers + the portal toggle.
  const fetched = await guild.members.fetch({ limit: 200 });
  const members = [...fetched.values()];

  rosterCache.set(guild.id, { at: Date.now(), members });
  return members;
}

export async function buildServerRosterContext(msg) {
  if (!msg.guild) return "";

  let members;
  try {
    members = await fetchRoster(msg.guild);
  } catch (error) {
    console.error(
      "Roster fetch failed (is Server Members Intent enabled?):",
      error.message
    );
    return `

[SERVER ROSTER - UNAVAILABLE]
You could not read this server's member list. If the user asks who is on
the server, say you cannot see the member list right now. Do NOT guess
or invent member names.`;
  }

  const humans = members.filter((m) => !m.user.bot);
  const bots = members.filter((m) => m.user.bot);
  const shown = humans.slice(0, SERVER_ROSTER_MAX_MEMBERS);

  const withMemory = await Promise.all(
    shown.map((m) => getCompanionPublicInfo(m.id).catch(() => null))
  );

  const lines = shown.map((member, idx) => {
    const info = withMemory[idx];
    const display = member.displayName || member.user.username;
    const roles = member.roles.cache
      .filter((r) => r.name !== "@everyone")
      .sort((a, b) => b.position - a.position)
      .first(3)
      .map((r) => r.name);

    const parts = [
      `${display} (username: ${member.user.username}, id: ${member.id})`,
    ];

    if (info?.nickname) parts.push(`calls themselves "${info.nickname}"`);
    if (roles.length) parts.push(`roles: ${roles.join(", ")}`);
    if (member.joinedTimestamp) {
      parts.push(`joined ${relativeTime(member.joinedTimestamp)}`);
    }
    parts.push(info ? "you have memory of them" : "no memory yet");

    return `- ${parts.join(" | ")}`;
  });

  const truncated =
    humans.length > shown.length
      ? `\n(${humans.length - shown.length} more members not listed)`
      : "";

  const memoryBlocks = shown
    .map((member, idx) => {
      const info = withMemory[idx];
      if (!info) return null;

      const facts = safeParseFacts(info.facts);
      const body = [];
      if (info.summary) body.push(`  - ${info.summary}`);
      if (facts.length) body.push(...facts.map((f) => `  - ${f}`));
      if (!body.length) return null;

      return `${member.displayName || member.user.username}:\n${body.join("\n")}`;
    })
    .filter(Boolean);

  return `

[SERVER ROSTER - AUTHORITATIVE]
Server: "${msg.guild.name}" (id: ${msg.guild.id})
Total members: ${members.length} (${humans.length} humans, ${bots.length} bots)
This list is the ONLY source of truth for who is on this server. Never
invent a member. If a name is not listed here, they are not on this server.

${lines.join("\n")}${truncated}
${
  memoryBlocks.length
    ? `\nWhat you already know about some of them:\n${memoryBlocks.join("\n")}`
    : ""
}`;
}

// -------------------- DEEP CHANNEL TRANSCRIPT --------------------

function formatTranscriptLine(entry) {
  const who = entry.isBot ? `${BOT_NAME} (you)` : entry.authorName;
  const stamp = `${clock(entry.createdAt)} UTC, ${relativeTime(entry.createdAt)}`;
  const reply = entry.replyToName ? ` [replying to ${entry.replyToName}]` : "";
  const body = String(entry.content || "")
    .replace(/\s+/g, " ")
    .trim();

  if (!body) return null;
  return `[${stamp}] ${who}${reply}: ${body}`;
}

async function fetchLiveChannelEntries(msg, maxMessages, trimChars) {
  const collected = [];
  let before;

  while (collected.length < maxMessages) {
    const batchSize = Math.min(100, maxMessages - collected.length);
    const options = { limit: batchSize };
    if (before) options.before = before;

    const batch = await msg.channel.messages.fetch(options);
    if (!batch.size) break;

    const ordered = [...batch.values()];
    collected.push(...ordered);
    before = ordered[ordered.length - 1].id;

    if (batch.size < batchSize) break;
  }

  return collected
    .filter((m) => m.id !== msg.id)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((m) => {
      const raw = m.content?.trim() || "";
      const isCommand = raw.toLowerCase().startsWith(PREFIX.toLowerCase());
      const isBot = m.author.id === msg.client.user?.id;

      // Keep the bot's own replies (it must remember what it said).
      // Drop other bots and command invocations to reduce noise.
      if (m.author.bot && !isBot) return null;
      if (isCommand && !isBot) return null;

      const content = raw.slice(0, trimChars);
      if (!content) return null;

      return {
        messageId: m.id,
        authorId: m.author.id,
        authorName: m.member?.displayName || m.author.username,
        isBot,
        content,
        replyToName: m.mentions?.repliedUser?.username || null,
        createdAt: m.createdAt,
      };
    })
    .filter(Boolean);
}

export async function buildChannelContext(msg) {
  if (!msg.channel?.messages?.fetch) return "";

  const deep = isDeepContextChannel(msg.channel.id);
  const maxMessages = deep
    ? CHANNEL_CONTEXT_MAX_MESSAGES
    : RECENT_CONTEXT_MESSAGE_COUNT;
  const trimChars = deep
    ? CHANNEL_CONTEXT_TRIM_CHARS
    : RECENT_CONTEXT_TRIM_CHARS;
  const budget = deep ? CHANNEL_CONTEXT_MAX_CHARS : 2000;

  let entries = [];

  try {
    entries = await fetchLiveChannelEntries(msg, maxMessages, trimChars);
  } catch (error) {
    console.error("Failed to fetch channel context:", error.message);
  }

  // Backfill from the persistent log when Discord's window is not enough.
  if (deep) {
    try {
      const stored = await getChannelLog(msg.channel.id, maxMessages);
      const seen = new Set(entries.map((e) => e.messageId));
      const selfId = msg.client.user?.id;

      const older = stored
        .filter((row) => !seen.has(row.message_id))
        .filter((row) => row.message_id !== msg.id)
        .filter((row) => {
          const raw = String(row.content || "").trim();
          if (!raw) return false;

          const isSelf = row.author_id === selfId;

          // Same rules as the live path: drop other bots, drop command
          // invocations, keep our own replies.
          if (row.is_bot && !isSelf) return false;
          if (!isSelf && raw.toLowerCase().startsWith(PREFIX.toLowerCase())) {
            return false;
          }
          return true;
        })
        .map((row) => ({
          messageId: row.message_id,
          authorId: row.author_id,
          authorName: row.author_name,
          isBot: row.is_bot,
          content: String(row.content || "").slice(0, trimChars),
          replyToName: null,
          createdAt: row.created_at,
        }));

      entries = [...older, ...entries].sort(
        (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
      );
    } catch (error) {
      console.error("Failed to read channel log:", error.message);
    }
  }

  if (!entries.length) return "";

  // Participant tally so the AI knows who is active in this channel.
  const tally = new Map();
  for (const e of entries) {
    const key = e.authorName;
    tally.set(key, (tally.get(key) || 0) + 1);
  }

  const participants = [...tally.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name} (${count})`)
    .join(", ");

  // Keep the most recent lines within the character budget.
  const lines = [];
  let used = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const line = formatTranscriptLine(entries[i]);
    if (!line) continue;
    if (used + line.length > budget) break;
    lines.unshift(line);
    used += line.length;
  }

  if (!lines.length) return "";

  const scope = deep
    ? `REGISTERED CONTEXT CHANNEL -- extended transcript (${lines.length} messages)`
    : `recent messages (${lines.length})`;

  return `

[CHANNEL TRANSCRIPT - ${scope}]
Channel: #${msg.channel.name || "unknown"} (id: ${msg.channel.id})
Active participants in this window: ${participants}
Oldest first, newest last. Lines marked "${BOT_NAME} (you)" are your own
previous messages -- treat them as things you actually said.
Members may be talking to EACH OTHER, not to you. Use this to follow the
ongoing topic, attribute statements to the right person, and answer
questions about who said what. Do not invent lines that are not here.

${lines.join("\n")}`;
}