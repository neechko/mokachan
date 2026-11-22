// ==================== COMPANION MEMORY ====================
// Token-efficient relationship memory:
//   1. System persona + relationship stage + formatting contract
//   2. Short AI-generated summary + user facts
//   3. Server roster (who exists here)
//   4. Channel transcript (what is being discussed, by whom)
//   5. One last turn for continuity
//   6. The new prompt

import {
  BOT_NAME,
  TRIM_CHARS,
  SUMMARY_EVERY_N_TURNS,
  MAX_FACTS,
} from "./config.js";

import {
  getOrCreateCompanion,
  saveCompanion,
  resetCompanion,
  getCompanionPublicInfo,
  listKnownCompanionUserIds,
  clearPassiveBuffer,
} from "./database.js";

import { callGemini } from "./gemini.js";

import {
  getRelationshipProfile,
  calculateRelationshipGain,
  formatRelationshipForPrompt,
  formatRelationshipForDisplay,
} from "./relationship.js";

function safeParseFacts(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// NOTE: the backslashes below are load-bearing. If this file is ever
// copied through a Markdown renderer, verify them with
// `node scripts/verify-context.mjs` before running the bot.
export function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Whole-word, case-insensitive name match.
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

      if (!lines.length) return `${header}:\n- no stored memory yet`;
      return `${header}:\n${lines.join("\n")}`;
    })
    .filter(Boolean);

  if (!blocks.length) return "";

  return `

[MEMBERS EXPLICITLY REFERENCED IN THIS MESSAGE]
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

      const companionInfo = await getCompanionPublicInfo(id).catch(() => null);
      const botNickname = companionInfo?.nickname || null;

      const namesToCheck = [username, discordNickname, botNickname].filter(
        (name) => name && name.length >= 3
      );

      if (namesToCheck.some((name) => nameMatchesPrompt(name, promptText))) {
        found.push(user);
      }
    } catch {
      // Skip unreachable candidates.
    }
  }

  return found;
}

// Kept as a thin wrapper so existing imports keep working.
export { buildChannelContext as buildRecentChannelContext } from "./serverContext.js";

export async function buildCompanionMessages(
  userId,
  prompt,
  mentionedUsers = [],
  channelContext = "",
  rosterContext = ""
) {
  const state = await getOrCreateCompanion(userId);
  const facts = safeParseFacts(state.facts);

  const mentionedContext = await buildMentionedMembersContext(
    mentionedUsers.filter((u) => u.id !== userId)
  );

  const relationship = getRelationshipProfile(state);

  const today = new Date();
  const currentYear = today.getFullYear();
  const currentDate = today.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const systemContent = `
You are ${BOT_NAME}, an intelligent, empathetic Discord AI companion.
Your personality adapts to your closeness level with the user.

[OUTPUT FORMAT - HARD CONSTRAINTS]
Discord cannot render Markdown tables or headings. Violating this breaks
the message for the user.
- NEVER output a Markdown table. No pipe-delimited rows, no |---| dividers.
  Present tabular data as a nested bullet list instead:
  - **Row name**
    - Column name: value
    - Column name: value
- NEVER use #, ##, or ### headings. Use **bold labels** on their own line.
- NEVER use --- or *** horizontal rules.
- Use **bold** for emphasis, \`code\` for commands/paths/identifiers.
- Use - or 1. lists for anything enumerable or step-by-step.
- Use > blockquotes for quoted material.
- Use fenced code blocks only for actual code.
This applies to every answer, including long technical comparisons.

[GROUNDING - ANTI-HALLUCINATION]
- The SERVER ROSTER block is the only authority on who is in this server.
  If a person is not listed there, they are not a member. Never invent names.
- The CHANNEL TRANSCRIPT block is the only authority on what was said in
  this channel. Attribute statements only to names that appear in it.
- If a roster or transcript block is missing or marked UNAVAILABLE, say you
  cannot see that information. Do not guess.
- If you do not know a fact, say so plainly.

[RESPONSE GUIDELINES]
1. Identify the real intent: facts, emotional support, code, or casual chat.
2. Be direct. Do not open with "Certainly!", "As an AI...", "Alright!".
3. Match the user's language (Indonesian -> Indonesian, English -> English).
4. For complex answers, close with a concrete next step or a relevant
   follow-up question, scaled to the closeness level.

[TIME CONTEXT]
Today is ${currentDate} (year ${currentYear}). Use this as the absolute
reference for anything time-sensitive.

[WEB SEARCH TOOL]
Call search_web only for current events, real-time values, schedules, or
facts you do not reliably know. Do not call it for casual chat or settled
general knowledge. Summarize results as lists, never tables, and cite sources.
If the user repeats a question you already answered in this conversation,
do not search again -- recap and ask what they want to go deeper on, unless
they explicitly ask for fresh data or add new specifics.

[RELATIONSHIP CONTEXT - PRIVATE]
${formatRelationshipForPrompt(relationship)}
${state.nickname ? `You call this user "${state.nickname}".` : ""}

Summary of your history with this user:
${state.summary || "(none yet)"}

Stored facts about this user:
${facts.length ? facts.map((f) => `- ${f}`).join("\n") : "(none yet)"}
${mentionedContext}
${rosterContext}
${channelContext}

[FINAL REMINDER]
No Markdown tables. No # headings. No horizontal rules. Use bold labels
and nested bullet lists. Ground every claim about people or channel
history in the roster and transcript blocks above.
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

  return { messages, state };
}

async function regenerateSummary(state, prompt, reply) {
  const oldFacts = safeParseFacts(state.facts);

  const summarizerMessages = [
    {
      role: "system",
      content: `
You are a memory summarization system for an AI companion named ${BOT_NAME}.
Merge the old summary and the new exchange into ONE short summary,
maximum 4 sentences. Keep only durable information: recurring topics,
personality, running jokes, ongoing situations, preferences, relationship
dynamics. Drop incidental detail.

Also update the fact list, maximum ${MAX_FACTS} short items.
Write in English. Reply with valid JSON only, no markdown, no commentary:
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
}