// ==================== COMPANION MEMORY ====================
// Prompt assembly order:
//   1. Character + language + register + humanisation rules
//   2. Style mirroring (user, then server)
//   3. Hard output constraints
//   4. Grounding data: roster, transcript, memory
//   5. One last turn
//   6. The new prompt
//
// Character and style come first because they determine the shape of the
// answer. Format constraints come after so they act as a filter on that
// shape rather than dictating a structured report for every message.

import {
  BOT_NAME,
  TRIM_CHARS,
  SUMMARY_EVERY_N_TURNS,
  MAX_FACTS,
  STYLE_MIRROR_ENABLED,
  STYLE_REFRESH_EVERY,
  STYLE_SAMPLE_LIMIT,
  OPENING_MEMORY_SIZE,
} from "./config.js";

import {
  getOrCreateCompanion,
  saveCompanion,
  resetCompanion,
  getCompanionPublicInfo,
  listKnownCompanionUserIds,
  clearPassiveBuffer,
  getRecentHistory,
  getAuthorChannelSamples,
  saveSpeechStyle,
  saveGuildStyle,
  getGuildStyle,
  getChannelLog,
} from "./database.js";

import { callGemini } from "./gemini.js";

import {
  getRelationshipProfile,
  calculateRelationshipGain,
  formatRelationshipForDisplay,
} from "./relationship.js";

import { buildPersonaBlock, detectRegister } from "./persona.js";

import {
  analyzeSpeechStyle,
  formatStyleForPrompt,
  formatServerVibeForPrompt,
  buildLanguageRule,
  formatLanguageRule,
} from "./speechStyle.js";

// Recent reply openings per user, used to suppress repetitive starts.
const recentOpenings = new Map();

function rememberOpening(userId, text) {
  const firstWords = String(text || "")
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join(" ")
    .toLowerCase();

  if (!firstWords) return;

  const list = recentOpenings.get(userId) || [];
  list.push(firstWords);
  while (list.length > OPENING_MEMORY_SIZE) list.shift();
  recentOpenings.set(userId, list);
}

function openingBlock(userId) {
  const list = recentOpenings.get(userId);
  if (!list || !list.length) return "";

  return `

[OPENINGS YOU ALREADY USED RECENTLY]
${list.map((o) => `- "${o}..."`).join("\n")}
Do not start this reply with any of these. Vary your entry point.`;
}

function safeParseFacts(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeParseStyle(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// NOTE: these backslashes are load-bearing. If this file is ever copied
// through a Markdown renderer, run scripts/verify-context.mjs before
// starting the bot.
export function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function nameMatchesPrompt(name, promptText) {
  if (!name || name.length < 3) return false;
  const re = new RegExp(`\\b${escapeRegex(name)}\\b`, "i");
  return re.test(promptText);
}

async function buildMentionedMembersContext(mentionedUsers) {
  if (!mentionedUsers.length) return "";

  const infos = await Promise.all(
    mentionedUsers.map((user) =>
      getCompanionPublicInfo(user.id).catch(() => null)
    )
  );

  const blocks = infos
    .map((info, idx) => {
      const user = mentionedUsers[idx];
      const displayName = user.displayName || user.username;
      const lines = [];

      if (info?.summary) lines.push(`- About them: ${info.summary}`);
      const facts = safeParseFacts(info?.facts);
      if (facts.length) lines.push(...facts.map((f) => `- ${f}`));

      const header = `${displayName} (id: ${user.id})${
        info?.nickname ? `, calls themselves "${info.nickname}"` : ""
      }`;

      return `${header}:\n${
        lines.length ? lines.join("\n") : "- no stored memory yet"
      }`;
    })
    .filter(Boolean);

  if (!blocks.length) return "";

  return `

[MEMBERS REFERENCED IN THIS MESSAGE]
${blocks.join("\n\n")}`;
}

export async function findNameMentionedUsers(msg, promptText, excludeIds = new Set()) {
  if (!promptText) return [];

  const knownIds = await listKnownCompanionUserIds(msg.author.id);
  const candidates = knownIds.filter((id) => !excludeIds.has(id));
  if (!candidates.length) return [];

  const found = [];

  for (const id of candidates) {
    try {
      let username = null;
      let discordNickname = null;
      let user = null;

      if (msg.guild) {
        const member = await msg.guild.members.fetch(id).catch(() => null);
        if (!member) continue;
        username = member.user.username;
        discordNickname = member.nickname;
        user = member.user;
      } else {
        user = await msg.client.users.fetch(id).catch(() => null);
        if (!user) continue;
        username = user.username;
      }

      const info = await getCompanionPublicInfo(id).catch(() => null);
      const names = [username, discordNickname, info?.nickname].filter(
        (n) => n && n.length >= 3
      );

      if (names.some((n) => nameMatchesPrompt(n, promptText))) found.push(user);
    } catch {
      // Skip unreachable candidates.
    }
  }

  return found;
}

export { buildChannelContext as buildRecentChannelContext } from "./serverContext.js";

// Collect real message samples for one user, then analyse them.
async function refreshUserStyle(userId, msg) {
  const samples = [];

  if (msg?.channel?.id) {
    const channelSamples = await getAuthorChannelSamples(
      msg.channel.id,
      userId,
      STYLE_SAMPLE_LIMIT
    ).catch(() => []);
    samples.push(...channelSamples);
  }

  const history = await getRecentHistory(userId, 30).catch(() => []);
  samples.push(...history.map((h) => h.prompt).reverse());

  const profile = analyzeSpeechStyle(samples);
  if (profile.confident) await saveSpeechStyle(userId, profile);
  return profile;
}

async function refreshGuildStyle(msg) {
  if (!msg?.guild || !msg?.channel?.id) return null;

  const log = await getChannelLog(msg.channel.id, STYLE_SAMPLE_LIMIT).catch(
    () => []
  );
  const samples = log.filter((r) => !r.is_bot).map((r) => r.content);

  const profile = analyzeSpeechStyle(samples);
  if (profile.confident) await saveGuildStyle(msg.guild.id, profile);
  return profile;
}

export async function buildCompanionMessages(
  userId,
  prompt,
  mentionedUsers = [],
  channelContext = "",
  rosterContext = "",
  msg = null
) {
  const state = await getOrCreateCompanion(userId);
  const facts = safeParseFacts(state.facts);
  const relationship = getRelationshipProfile(state);
  const register = detectRegister(prompt, relationship.level);

  const mentionedContext = await buildMentionedMembersContext(
    mentionedUsers.filter((u) => u.id !== userId)
  );

  let userStyleBlock = "";
  let serverStyleBlock = "";
  let userStyleProfile = null;
  let guildStyleProfile = null;

  if (STYLE_MIRROR_ENABLED) {
    userStyleProfile = safeParseStyle(state.speech_style);

    const interactions = Number(state.interaction_count) || 0;
    const needsRefresh =
      !userStyleProfile?.confident ||
      interactions % STYLE_REFRESH_EVERY === 0;

    if (needsRefresh && msg) {
      userStyleProfile = await refreshUserStyle(userId, msg).catch(
        () => userStyleProfile
      );
    }

    userStyleBlock = formatStyleForPrompt(userStyleProfile, "this user");

    if (msg?.guild) {
      guildStyleProfile = await getGuildStyle(msg.guild.id).catch(() => null);
      serverStyleBlock = formatServerVibeForPrompt(guildStyleProfile);

      if (!guildStyleProfile?.confident) {
        refreshGuildStyle(msg).catch(() => {});
      }
    }
  }

  // Language is resolved even when style mirroring is off or the user is new.
  const languageRule = buildLanguageRule(
    prompt,
    userStyleProfile,
    guildStyleProfile
  );

  const personaBlock = buildPersonaBlock(
    register,
    relationship,
    formatLanguageRule(languageRule)
  );

  const languageLabel =
    languageRule.code === "id"
      ? "Indonesian"
      : languageRule.code === "en"
      ? "English"
      : "match the user's last language";

  const today = new Date();
  const currentDate = today.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const systemContent = `
${personaBlock}
${userStyleBlock}
${serverStyleBlock}

[OUTPUT FORMAT - HARD CONSTRAINTS]
Discord cannot render Markdown tables or headings.
- Never output a Markdown table. No pipe rows, no |---| dividers.
  If data is genuinely tabular, use a nested list:
  - **Row name**
    - Column: value
- Never use #, ##, or ###. Use a **bold label** on its own line.
- Never use --- or *** horizontal rules.
- Fenced code blocks only for actual code.
These constraints override any instinct to produce a structured report.
They do NOT mean you should use lists everywhere. In casual and emotional
registers, write plain prose with no list at all.

[GROUNDING]
- The SERVER ROSTER is the only authority on who is in this server. If a
  name is absent, they are not a member. Never invent one.
- The CHANNEL TRANSCRIPT is the only authority on what was said here.
  Attribute statements only to names present in it. Lines marked
  "${BOT_NAME} (you)" are your own past messages.
- If a block is missing or marked UNAVAILABLE, say you cannot see it.
- If you do not know a fact, say so plainly. Never fabricate.

[TIME]
Today is ${currentDate}, year ${today.getFullYear()}.

[WEB SEARCH]
Call search_web only for current events, live values, schedules, or facts
you do not reliably know. Not for chat, not for settled knowledge.
Present findings in your own voice as prose or a short list, never a table.
If the user repeats a question you already answered here, do not search
again unless they ask for fresh data or add new specifics.

[MEMORY OF THIS USER - PRIVATE]
${state.nickname ? `You call them "${state.nickname}".` : ""}
Summary of your history together:
${state.summary || "(none yet)"}

Things you remember about them:
${facts.length ? facts.map((f) => `- ${f}`).join("\n") : "(none yet)"}
${mentionedContext}
${rosterContext}
${channelContext}
${openingBlock(userId)}

[BEFORE YOU ANSWER]
Register is ${register.key}. ${register.length}
Language: ${languageLabel}.
Sound like ${BOT_NAME}, not like a help desk. No table, no heading, no
restating the question, no closing summary. Do not end with a question
unless you actually need one.
`.trim();

  const messages = [{ role: "system", content: systemContent }];

  if (state.last_prompt && state.last_response) {
    messages.push({
      role: "user",
      content: state.last_prompt.slice(-TRIM_CHARS),
    });
    messages.push({
      role: "assistant",
      content: state.last_response.slice(-TRIM_CHARS),
    });
  }

  messages.push({ role: "user", content: prompt });

  return { messages, state, register, languageRule };
}

async function regenerateSummary(state, prompt, reply) {
  const oldFacts = safeParseFacts(state.facts);

  const summarizerMessages = [
    {
      role: "system",
      content: `
You are a memory summarization system for an AI companion named ${BOT_NAME}.
Merge the old summary and the new exchange into ONE short summary, maximum
4 sentences. Keep durable information: recurring topics, personality,
running jokes, ongoing situations, preferences, relationship dynamics.
Drop incidental detail.

Also update the fact list, maximum ${MAX_FACTS} short items.
Write in English. This is internal storage, not user-facing output.
Reply with valid JSON only, no markdown, no commentary:
{"summary": "...", "facts": ["...", "..."]}
`.trim(),
    },
    {
      role: "user",
      content: `
Old summary:
${state.summary || "(empty)"}

Old facts:
${oldFacts.length ? oldFacts.join(", ") : "(empty)"}

New exchange:
User: ${prompt}
${BOT_NAME}: ${reply}
`.trim(),
    },
  ];

  const outcome = await callGemini(summarizerMessages, { useTools: false });
  if (!outcome) return null;

  try {
    const cleaned = outcome.result.replace(/```json|```/gi, "").trim();
    const parsed = JSON.parse(cleaned);

    return {
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : state.summary,
      facts: Array.isArray(parsed.facts)
        ? parsed.facts.filter((f) => typeof f === "string").slice(0, MAX_FACTS)
        : oldFacts,
    };
  } catch (error) {
    console.error("Failed to parse companion summary:", error.message);
    return null;
  }
}

export async function updateCompanionAfterReply(userId, state, prompt, reply) {
  rememberOpening(userId, reply);

  const gain = calculateRelationshipGain(state, prompt, reply, {
    source: "command",
  });

  const newRelationshipXp = (Number(state.relationship_xp) || 0) + gain.xp;

  const clamp = (v) => Math.max(0, Math.min(100, v));
  const newTrust = clamp((Number(state.trust) || 0) + gain.trustDelta);
  const newComfort = clamp((Number(state.comfort) || 0) + gain.comfortDelta);
  const newFamiliarity = clamp(
    (Number(state.familiarity) || 0) + gain.familiarityDelta
  );

  const turns = (state.turns_since_summary || 0) + 1;

  let summary = state.summary;
  let facts = state.facts;
  let turnsSinceSummary = turns;

  if (turns >= SUMMARY_EVERY_N_TURNS) {
    const updated = await regenerateSummary(state, prompt, reply);
    if (updated) {
      summary = updated.summary;
      facts = JSON.stringify(updated.facts);
    }
    turnsSinceSummary = 0;
  }

  await saveCompanion(userId, {
    relationship_xp: newRelationshipXp,
    trust: newTrust,
    comfort: newComfort,
    familiarity: newFamiliarity,
    interaction_count: (Number(state.interaction_count) || 0) + 1,
    last_interaction_at: gain.now,
    xp_day: gain.dayXp,
    xp_day_date: gain.dayDate,
    summary,
    facts,
    last_prompt: prompt,
    last_response: reply,
    turns_since_summary: turnsSinceSummary,
  });

  return {
    relationship: getRelationshipProfile({
      ...state,
      relationship_xp: newRelationshipXp,
      trust: newTrust,
      comfort: newComfort,
      familiarity: newFamiliarity,
    }),
    gainedXp: gain.xp,
  };
}

export async function getCompanionProfile(userId) {
  const state = await getOrCreateCompanion(userId);
  const relationship = getRelationshipProfile(state);

  return {
    ...state,
    facts: safeParseFacts(state.facts),
    relationship,
    speechStyle: safeParseStyle(state.speech_style),
    label: relationship.stageLabel,
    relationshipText: formatRelationshipForDisplay(relationship),
  };
}

export async function getCompanionPublicProfile(userId) {
  const info = await getCompanionPublicInfo(userId);
  if (!info) return null;

  const relationship = getRelationshipProfile(info);

  return {
    ...info,
    facts: safeParseFacts(info.facts),
    relationship,
    label: relationship.stageLabel,
    relationshipText: formatRelationshipForDisplay(relationship),
  };
}

export async function resetCompanionMemory(userId) {
  await resetCompanion(userId);
  await clearPassiveBuffer(userId);
  recentOpenings.delete(userId);
}