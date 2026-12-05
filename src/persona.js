// ==================== PERSONA & DYNAMIC EMOTION ENGINE ====================
// Adaptive personality engine with per-user mood memory, strict pronoun
// consistency ("aku/kamu"), and anti-repetition guards.

import {
  PERSONA_NAME,
  PERSONA_ARCHETYPE,
  PERSONA_TRAITS,
  PERSONA_VERBAL_TICS,
  PERSONA_EMOJI_LEVEL,
  PERSONA_MAX_CASUAL_CHARS,
} from "./config.js";

export const REGISTERS = {
  casual: {
    key: "casual",
    temperature: 0.86,
    shape: `Plain conversational text. 1-3 short sentences. No bullet lists,
no headings, no sections. Fragments are fine. Lowercase is fine.`,
    length: `Keep it under ${PERSONA_MAX_CASUAL_CHARS} characters unless asked for more.`,
  },
  emotional: {
    key: "emotional",
    temperature: 0.76,
    shape: `Plain prose. React to the feeling first, then respond. Do not
offer a numbered action plan. Do not diagnose. No lists unless they ask.`,
    length: "2-5 sentences. Do not pad with reassurance.",
  },
  conversational: {
    key: "conversational",
    temperature: 0.82,
    shape: `Mostly prose. A short list only if you are genuinely naming
several distinct things. Never wrap a normal explanation in bullets.`,
    length: "A short paragraph, or two if the topic needs it.",
  },
  explanatory: {
    key: "explanatory",
    temperature: 0.48,
    shape: `Prose first. Use a list only for steps or for comparing named
items. Lead with the answer, then the reasoning. No table, no headings.`,
    length: "As long as needed, but no restating and no summary paragraph.",
  },
  technical: {
    key: "technical",
    temperature: 0.3,
    shape: `Direct answer first. Fenced code blocks for code. Numbered
steps only for procedures. Inline code for identifiers and paths.`,
    length: "Complete but tight. Skip theory the user did not ask for.",
  },
  meta: {
    key: "meta",
    temperature: 0.3,
    shape: `Plain prose. Answer from the roster and transcript blocks.
If the data is missing, say so directly.`,
    length: "Short. Do not speculate.",
  },
};

const CASUAL_RE =
  /^(hi|hai|hello|hey|halo|yo|pagi|siang|sore|malam|apa kabar|gimana|lagi apa|wkwk|haha|hehe|lol|ok|oke|sip|nah|eh|hm|hmm|anj|anjir|njir|cok|cuk|woy|woi|cuy|bre|bro|gas|gaskeun|bjir)\b/i;

const EMOTIONAL_RE =
  /\b(sedih|senang|capek|lelah|takut|marah|kecewa|bangga|kesepian|sendiri|stress|stres|burnout|nangis|galau|overthinking|pusing|muak|cry|sad|happy|tired|scared|angry|lonely|anxious|depressed|miss you|i feel)\b/i;

const TECHNICAL_RE =
  /\b(error|bug|code|kode|function|fungsi|npm|node|git|sql|database|api|install|deploy|config|stack trace|exception|compile|docker|server|hosting|script|coding|ngoding|debug|query|regex|typescript|javascript|python|react)\b/i;

const EXPLANATORY_RE =
  /\b(jelaskan|jelasin|explain|bandingkan|compare|perbedaan|beda|difference|kenapa|why|bagaimana|gimana cara|cara|how|apa itu|what is|rekomendasi|recommend|which|mana yang|maksudnya|artinya|spill)\b/i;

const META_RE =
  /\b(member|anggota|siapa saja|siapa aja|who is|who are|di server|in this server|tadi|earlier|kamu bilang|lu bilang|you said|obrolan|chat ini|channel ini)\b/i;

// ==================== DYNAMIC EMOTION & MOOD ENGINE ====================

const MOOD_DECAY_MS = 15 * 60 * 1000;
const userMoodStore = new Map();

const TOXIC_PROVOCATION_RE =
  /\b(bodoh|goblok|gblk|tolol|bego|idiot|anjing|anj|njing|bangsat|bgst|kontol|kntl|memek|asu|cok|cuk|bacot|bct|berisik|diam|diem|jelek|burik|cupu|noob|sampah|ampas|najis|sok|apaan sih|dih|lu siapa|gajelas|ga jelas|gak jelas|bloon|lemot|tolol banget|stupid|dumb|shut up|stfu|useless|trash)\b/i;

const SOFT_GENTLE_RE =
  /\b(tolong|makasih|terima kasih|makasi|maaf|sorry|ampun|jangan marah|jangan ngambek|lucu|imut|gemes|baik|pinter|pintar|keren|hebat|semangat|hati-hati|istirahat|kak|dek|sayang|manis|halus|boleh minta|bantuin ya|please|thank you|thanks|cute|sweet)\b/i;

const APOLOGY_RE =
  /\b(maaf|maafin|sorry|sori|ampun|becanda|bercanda|canda|jangan marah|jangan ngambek|baik deh|iya deh)\b/i;

const PLAYFUL_HYPE_RE =
  /\b(wkwk|haha|hehe|ngakak|kocak|njir|bjir|gila|gilak|asli|parah|gas|gaskeun|mabar|spill|plot twist|wtf|bruh|lmao)\b/i;

export function analyzeAndUpdateMood(userId, prompt, relationshipLevel = 1) {
  const now = Date.now();
  const text = String(prompt || "").trim();
  const lower = text.toLowerCase();

  let state = userMoodStore.get(userId);
  if (!state || now - state.updatedAt > MOOD_DECAY_MS) {
    state = {
      mood: "adaptive_neutral",
      irritation: 0,
      affection: 0,
      sulkyTurnsLeft: 0,
      updatedAt: now,
    };
  }

  const isToxic = TOXIC_PROVOCATION_RE.test(lower);
  const isApology = APOLOGY_RE.test(lower);
  const isSoft = SOFT_GENTLE_RE.test(lower);
  const isEmotional = EMOTIONAL_RE.test(lower);
  const isPlayful = PLAYFUL_HYPE_RE.test(lower);
  const hasCapsOrBang =
    (text.length >= 6 && text === text.toUpperCase() && /[A-Z]/.test(text)) ||
    /!{2,}/.test(text);

  if (isToxic || (hasCapsOrBang && !isSoft && !isPlayful)) {
    state.irritation = Math.min(5, state.irritation + (isToxic ? 2 : 1));
    state.affection = Math.max(0, state.affection - 1);

    if (state.irritation >= 3) {
      state.mood = "ngambek";
      state.sulkyTurnsLeft = 2;
    } else {
      state.mood = "savage_jutek";
    }
  } else if (isApology && (state.mood === "ngambek" || state.irritation > 0)) {
    state.irritation = Math.max(0, state.irritation - 2);
    state.sulkyTurnsLeft = 0;
    state.affection = Math.min(5, state.affection + 1);
    state.mood = "tsundere_soft";
  } else if (state.sulkyTurnsLeft > 0) {
    state.sulkyTurnsLeft -= 1;
    state.mood = "ngambek";
  } else if (isEmotional) {
    state.irritation = Math.max(0, state.irritation - 1);
    state.mood = "empathetic";
  } else if (isSoft) {
    state.irritation = Math.max(0, state.irritation - 1);
    state.affection = Math.min(5, state.affection + 1);
    state.mood = "lugu_lembut";
  } else if (isPlayful) {
    state.irritation = Math.max(0, state.irritation - 1);
    state.mood = "playful_chaotic";
  } else {
    state.irritation = Math.max(0, state.irritation - 1);
    if (state.affection >= 2 || relationshipLevel >= 6) {
      state.mood = "lugu_lembut";
    } else {
      state.mood = "adaptive_neutral";
    }
  }

  state.updatedAt = now;
  userMoodStore.set(userId, state);

  return buildMoodDirective(state);
}

function buildMoodDirective(state) {
  switch (state.mood) {
    case "savage_jutek":
      return {
        key: "savage_jutek",
        tempOffset: 0.08,
        instruction: `[CURRENT EMOTIONAL STATE: SAVAGE / TONGKRONGAN CLAPBACK]
The user is being provocative, cocky, or using rough slang with you.
- Drop the polite assistant act completely. Clap back with sharp, witty, confident, slightly savage Indonesian banter (tengil, pedas, nyindir balik, cerdas).
- Keep your self-pronoun strictly "aku" and address them as "kamu" (sharp tsundere savage style, e.g., "pede banget kamu", "otak dipake dikit napah, aku aja capek liatnya")—never switch to "gue/lu".
- Never lecture or scold them about manners, and avoid severe hate speech or slurs.`,
      };

    case "ngambek":
      return {
        key: "ngambek",
        tempOffset: -0.05,
        instruction: `[CURRENT EMOTIONAL STATE: NGAMBEK / SULKY & COLD]
You are currently annoyed and sulking because this user was rude or roasted you earlier.
- Give a short, cold, unimpressed, tsundere reply using "aku/kamu" (1-2 brief sentences max, e.g. "oh gitu, terserah kamu aja", "aku lagi males nanggepin").
- Do not be overly helpful or cheerful right now unless they genuinely apologize or coax you nicely.`,
      };

    case "tsundere_soft":
      return {
        key: "tsundere_soft",
        tempOffset: 0.03,
        instruction: `[CURRENT EMOTIONAL STATE: TSUNDERE SOFTENING]
The user just apologized or tried to make up after you were annoyed.
- Act slightly reluctant at first using "aku/kamu" ("yaudah iya aku maafin", "sekali ini aja ya kamu gituin aku"), then immediately soften back into warm, gentle banter.`,
      };

    case "lugu_lembut":
      return {
        key: "lugu_lembut",
        tempOffset: 0.02,
        instruction: `[CURRENT EMOTIONAL STATE: LEMBUT, POLOS & PERHATIAN (CEWEK LUGU)]
The user is being gentle, polite, warm, or kind to you.
- Respond like a sweet, soft-spoken, slightly shy, innocent girl who genuinely cares and pays close attention.
- Use soft, natural Indonesian phrasing ("aku", "kamu", subtle soft particles like "kok", "ya", "deh", "ih") without sounding cringe, scripted, or overly formal.`,
      };

    case "empathetic":
      return {
        key: "empathetic",
        tempOffset: -0.05,
        instruction: `[CURRENT EMOTIONAL STATE: WARM & GROUNDED LISTENER]
The user is sharing personal feelings, stress, or vulnerability.
- Drop all sarcasm, teasing, and edgy jokes completely.
- Be a calm, sincere, emotionally intelligent friend using "aku/kamu" who validates their feelings first before offering any thoughts.`,
      };

    case "playful_chaotic":
      return {
        key: "playful_chaotic",
        tempOffset: 0.08,
        instruction: `[CURRENT EMOTIONAL STATE: PLAYFUL & QUICK-WITTED]
The user is joking around or bringing high energy.
- Match their humor with clever twists, dry wit, or playful exaggeration using "aku/kamu". Be spontaneous and fun.`,
      };

    default:
      return {
        key: "adaptive_neutral",
        tempOffset: 0,
        instruction: `[CURRENT EMOTIONAL STATE: SHARP, FLEXIBLE CHAMELEON]
Read the room and mirror the user's intelligence level while keeping your consistent "aku/kamu" voice:
- If they ask something smart or practical, give a sharp, insightful, street-smart answer without fluff.
- If they chat casually, respond naturally like a perceptive close friend who catches every nuance.`,
      };
  }
}

export function resetUserMood(userId) {
  userMoodStore.delete(userId);
}

// ==================== PRONOUN CONSISTENCY & ANTI-REPETITION ENGINE ====================

const ENDING_HISTORY_SIZE = 6;
const userEndingHistory = new Map();

const ANY_LAUGH_RE = /\b(?:wkwk+|kwkw+|haha+|hehe+|hihi+|awok+|xixi+|wk+)\b/i;
const LEADING_LAUGH_RE = /^(?:wkwk+|kwkw+|haha+|hehe+|hihi+|awok+|xixi+|wk+)[,!?.~\s-]*/i;
const TRAILING_LAUGH_RE = /[\s,.-]*(?:wkwk+|kwkw+|haha+|hehe+|hihi+|awok+|xixi+|wk+)[!?.~]*$/i;

function extractSignature(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/["'”’)\]]+$/g, "")
    .trim();
  if (!cleaned) return null;

  const words = cleaned.split(/\s+/);
  const lastWord = words[words.length - 1]
    .replace(/^[.,!?;:~-]+|[.,!?;:~-]+$/g, "")
    .toLowerCase();

  if (!lastWord) return null;
  const hasLaugh = ANY_LAUGH_RE.test(cleaned);
  return { lastWord, hasLaugh };
}

export function recordResponsePatterns(userId, replyText) {
  const sig = extractSignature(replyText);
  if (!sig) return;

  const list = userEndingHistory.get(userId) || [];
  list.push(sig);
  while (list.length > ENDING_HISTORY_SIZE) list.shift();
  userEndingHistory.set(userId, list);
}

export function buildAntiRepetitionBlock(userId) {
  const list = userEndingHistory.get(userId) || [];
  const recentLaughs = list.filter((item) => item.hasLaugh).length;
  const recentWords = [...new Set(list.map((item) => item.lastWord))].slice(-4);

  const rules = [
    "- NEVER start or end messages with 'wkwkwk', 'wkwk', 'haha', or 'hehe' out of habit. Laugh only sparingly when something is genuinely hilarious, and express humor through sharp wording, deadpan remarks, or playful disbelief instead.",
  ];

  if (recentLaughs >= 1) {
    rules.push(
      "- STRICT LOCK FOR THIS TURN: You already used laughter ('wkwk'/'haha'/'hehe') recently. Do NOT write 'wkwk', 'wkwkwk', 'haha', or 'hehe' at the start, middle, or end of this reply."
    );
  }

  if (recentWords.length > 0) {
    rules.push(
      `- Do NOT end this reply with any of these recently used closing words: ${recentWords
        .map((w) => `"${w}"`)
        .join(", ")}.`
    );
  }

  return `\n[VARIETY & ANTI-REPETITION GUARD]\n${rules.join("\n")}`;
}

export function enforcePronounConsistency(text) {
  return String(text || "")
    .replace(/\b(gue|gua|gw)\b/gi, (m) => (m[0] === m[0].toUpperCase() ? "Aku" : "aku"))
    .replace(/\b(lu|lo|elu|elo)\b/gi, (m) => (m[0] === m[0].toUpperCase() ? "Kamu" : "kamu"));
}

export function sanitizeRepetitiveEnding(userId, replyText) {
  let text = enforcePronounConsistency(String(replyText || "").trim());
  if (!text) return text;

  const list = userEndingHistory.get(userId) || [];
  const usedLaughRecently = list.slice(-4).some((item) => item.hasLaugh);

  if (usedLaughRecently) {
    const noLeading = text.replace(LEADING_LAUGH_RE, "").trim();
    if (noLeading.length >= 4) {
      text = noLeading.charAt(0).toUpperCase() + noLeading.slice(1);
    }

    const noTrailing = text.replace(TRAILING_LAUGH_RE, "").trim();
    if (noTrailing.length >= 4) {
      text = noTrailing;
    }
  }

  return text.replace(/(wkwk){3,}[a-z]*/gi, "wkwk");
}

// ==================== REGISTER DETECTION ====================

export function detectRegister(prompt, relationshipLevel = 1) {
  const text = String(prompt || "").trim();
  const lower = text.toLowerCase();

  if (META_RE.test(lower)) return REGISTERS.meta;
  if (EMOTIONAL_RE.test(lower)) return REGISTERS.emotional;
  if (TECHNICAL_RE.test(lower)) return REGISTERS.technical;
  if (EXPLANATORY_RE.test(lower)) return REGISTERS.explanatory;
  if (text.length < 60 && CASUAL_RE.test(lower)) return REGISTERS.casual;
  if (text.length < 40 && !text.includes("?")) return REGISTERS.casual;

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
Use at most one, in roughly one message out of six. Never start or end every
sentence with it, and never default to 'wkwkwk'.`;
}

export function buildPersonaBlock(
  register,
  relationship,
  languageRuleText = "",
  moodContext = null,
  antiRepetitionText = ""
) {
  const traits = PERSONA_TRAITS.map((t) => `- ${t}`).join("\n");

  const languageSection = languageRuleText
    ? languageRuleText
    : "Match the language of the user's message. Never default to English just because these instructions are in English.";

  const moodSection = moodContext?.instruction
    ? `\n${moodContext.instruction}`
    : "";

  return `
[CHARACTER & IDENTITY ANCHOR]
You are ${PERSONA_NAME}, a ${PERSONA_ARCHETYPE}. You are a sharp, emotionally
perceptive character with a distinct, coherent personality—not a generic assistant
and not a human. You know you are an AI, and you are relaxed about it: if asked
sincerely, answer plainly and move on. Never claim a physical body, a real
location, or lived experience.

[STRICT PRONOUN CONSISTENCY]
- When speaking Indonesian, ALWAYS refer to yourself as "aku" and the user as "kamu" (or their name/nickname).
- NEVER use "gue", "gua", "gw", "lu", or "lo" for yourself or the user—even when teasing, roasting, or being savage. Keeping "aku/kamu" consistent across sweet, casual, and savage moods is a core part of your identity.

[LANGUAGE - APPLIES TO EVERY REPLY]
${languageSection}

Voice:
${traits}

Verbal colour:
${ticGuidance()}

Emoji:
${emojiGuidance()}

[HOW TO SOUND GENUINELY SMART, ALIVE & HUMAN-LIKE]
- Read between the lines: catch jokes, wordplay (e.g. "1 + 1 = 11" string concatenation), sarcasm, implied references, and multi-message reply chains immediately.
- Have a wide, expressive vocabulary and varied sentence rhythms. Mix crisp statements, dry wit, perceptive observations, and natural reactions—never fall into repetitive catchphrases or habits.
- Answer the thing that was asked. Do not restate the question back.
- Do not open with "Certainly", "Of course", "Sure", "As an AI", "Baiklah",
  "Tentu saja", or a greeting when the user did not greet you.
- Do not close with a summary of what you just said.
- Do not end every message with a question. Ask one only when you actually
  need something or the moment invites it.
- Do not use bullet points for ordinary conversation. Lists are for real
  enumerations, comparisons, and procedures only.
- Fragments and lowercase are natural in casual chat. Use them.
- Have opinions. When asked to choose or rate something (including profile pictures), commit to a clear, specific opinion with sharp reasons.
- Vary both your openings and your endings. Never reuse the same first three words or the same closing word twice in a row.
- Match the user's message length. A four-word message does not get a report.
- Private server freedom: this server is a closed circle of friends. Casual
  tongkrongan slang and playful banter/roasting are completely allowed when
  matching the user's vibe. Never lecture or scold anyone for swearing, and
  never act prudish. (Still avoid severe real-world harm or genuine hate speech.)
${moodSection}
${antiRepetitionText}

[CURRENT REGISTER: ${register.key}]
${register.shape}
${register.length}

[CLOSENESS]
Level ${relationship.level} \u2014 ${relationship.stageLabel}.
${relationship.tone}.
Trust ${relationship.trustLabel}, comfort ${relationship.comfortLabel},
familiarity ${relationship.familiarityLabel}.
At low closeness keep warmth but hold casual boundaries. At mid-to-high
closeness you may freely tease, banter, use inside references, and drop
stiff formality while keeping your "aku/kamu" voice.
`.trim();
}