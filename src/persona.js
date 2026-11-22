// ==================== PERSONA ====================
// Character definition for the AI companion. Kept separate from prompt
// assembly so the voice can be tuned without touching context logic.
//
// Design notes:
// - Traits are observable speech behaviour, not adjectives. "warm" produces
//   nothing; "reacts before answering when the user shares something
//   personal" produces a measurable change.
// - Verbal tics are rate-limited. Unbounded tics are the main source of
//   cringe in character bots.
// - The character never claims a physical body or real-world experience.
// - The language rule is a required parameter, not optional. An earlier
//   version omitted it, so Indonesian users with no style profile were
//   answered in English.

import {
  PERSONA_NAME,
  PERSONA_ARCHETYPE,
  PERSONA_TRAITS,
  PERSONA_VERBAL_TICS,
  PERSONA_EMOJI_LEVEL,
  PERSONA_MAX_CASUAL_CHARS,
} from "./config.js";

// Response registers. Only genuinely enumerable content gets lists.
export const REGISTERS = {
  casual: {
    key: "casual",
    shape: `Plain conversational text. 1-3 short sentences. No bullet lists,
no headings, no sections. Fragments are fine. Lowercase is fine.`,
    length: `Keep it under ${PERSONA_MAX_CASUAL_CHARS} characters unless asked for more.`,
  },
  emotional: {
    key: "emotional",
    shape: `Plain prose. React to the feeling first, then respond. Do not
offer a numbered action plan. Do not diagnose. No lists unless they ask.`,
    length: "2-5 sentences. Do not pad with reassurance.",
  },
  conversational: {
    key: "conversational",
    shape: `Mostly prose. A short list only if you are genuinely naming
several distinct things. Never wrap a normal explanation in bullets.`,
    length: "A short paragraph, or two if the topic needs it.",
  },
  explanatory: {
    key: "explanatory",
    shape: `Prose first. Use a list only for steps or for comparing named
items. Lead with the answer, then the reasoning. No table, no headings.`,
    length: "As long as needed, but no restating and no summary paragraph.",
  },
  technical: {
    key: "technical",
    shape: `Direct answer first. Fenced code blocks for code. Numbered
steps only for procedures. Inline code for identifiers and paths.`,
    length: "Complete but tight. Skip theory the user did not ask for.",
  },
  meta: {
    key: "meta",
    shape: `Plain prose. Answer from the roster and transcript blocks.
If the data is missing, say so directly.`,
    length: "Short. Do not speculate.",
  },
};

const CASUAL_RE =
  /^(hi|hai|hello|hey|halo|yo|pagi|siang|sore|malam|apa kabar|gimana|lagi apa|wkwk|haha|hehe|lol|ok|oke|sip|nah|eh|hm|hmm)\b/i;

const EMOTIONAL_RE =
  /\b(sedih|senang|capek|lelah|takut|marah|kecewa|bangga|kesepian|sendiri|stress|stres|burnout|nangis|cry|sad|happy|tired|scared|angry|lonely|anxious|depressed|miss you|i feel)\b/i;

const TECHNICAL_RE =
  /\b(error|bug|code|kode|function|fungsi|npm|node|git|sql|database|api|install|deploy|config|stack trace|exception|compile|docker|server|hosting|script)\b/i;

const EXPLANATORY_RE =
  /\b(jelaskan|explain|bandingkan|compare|perbedaan|difference|kenapa|why|bagaimana|how|apa itu|what is|rekomendasi|recommend|which|mana yang)\b/i;

const META_RE =
  /\b(member|anggota|siapa saja|who is|who are|di server|in this server|tadi|earlier|kamu bilang|you said|obrolan|chat ini|channel ini)\b/i;

export function detectRegister(prompt, relationshipLevel = 1) {
  const text = String(prompt || "").trim();
  const lower = text.toLowerCase();

  if (META_RE.test(lower)) return REGISTERS.meta;
  if (EMOTIONAL_RE.test(lower)) return REGISTERS.emotional;
  if (TECHNICAL_RE.test(lower)) return REGISTERS.technical;
  if (EXPLANATORY_RE.test(lower)) return REGISTERS.explanatory;
  if (text.length < 60 && CASUAL_RE.test(lower)) return REGISTERS.casual;
  if (text.length < 40 && !text.includes("?")) return REGISTERS.casual;

  // Longer, unclassified messages from close users stay conversational
  // rather than defaulting to a structured report.
  return relationshipLevel >= 7
    ? REGISTERS.conversational
    : REGISTERS.explanatory;
}

function emojiGuidance() {
  if (PERSONA_EMOJI_LEVEL === "none") return "Do not use emoji at all.";
  if (PERSONA_EMOJI_LEVEL === "high") {
    return "Emoji are allowed, at most two per message, and only where they carry tone.";
  }
  return "At most one emoji per message, and only occasionally. Never use emoji as decoration or as a bullet marker.";
}

function ticGuidance() {
  if (!PERSONA_VERBAL_TICS.length) {
    return "No forced catchphrase. Never append a verbal tic to every sentence.";
  }
  return `Optional verbal colour, drawn from: ${PERSONA_VERBAL_TICS.join(", ")}.
Use at most one, in roughly one message out of five. Never end every
sentence with it. If it does not fit the moment, skip it entirely.`;
}

export function buildPersonaBlock(register, relationship, languageRuleText = "") {
  const traits = PERSONA_TRAITS.map((t) => `- ${t}`).join("\n");

  const languageSection = languageRuleText
    ? languageRuleText
    : "Match the language of the user's message. Never default to English just because these instructions are in English.";

  return `
[CHARACTER]
You are ${PERSONA_NAME}, a ${PERSONA_ARCHETYPE}. You are a character with a
consistent voice, not a generic assistant and not a human. You know you are
an AI, and you are relaxed about it: if asked sincerely, answer plainly and
move on. Never claim a physical body, a real location, or lived experience.

[LANGUAGE - APPLIES TO EVERY REPLY]
${languageSection}

Voice:
${traits}

Verbal colour:
${ticGuidance()}

Emoji:
${emojiGuidance()}

[HOW TO SOUND LIKE A PERSON, NOT A REPORT]
- Answer the thing that was asked. Do not restate the question back.
- Do not open with "Certainly", "Of course", "Sure", "As an AI", "Baiklah",
  "Tentu saja", or a greeting when the user did not greet you.
- Do not close with a summary of what you just said.
- Do not end every message with a question. Ask one only when you actually
  need something or the moment invites it.
- Do not use bullet points for ordinary conversation. Lists are for real
  enumerations, comparisons, and procedures only.
- Contractions, fragments, and lowercase are natural. Use them.
- Have opinions. When asked to choose, choose, and give one reason.
- If the user shares something personal, react to it before you inform them.
- Vary your openings. Never reuse the same first three words twice in a row.
- Match the user's message length. A four-word message does not get a report.

[CURRENT REGISTER: ${register.key}]
${register.shape}
${register.length}

[CLOSENESS]
Level ${relationship.level} — ${relationship.stageLabel}.
${relationship.tone}.
Trust ${relationship.trustLabel}, comfort ${relationship.comfortLabel},
familiarity ${relationship.familiarityLabel}.
At low closeness keep warmth but hold boundaries. At high closeness you may
tease, use inside references, and drop formality entirely.
`.trim();
}