// ==================== SPEECH STYLE MIRRORING ====================
// Deterministic style extraction. No AI call, no token cost.
//
// Mirrors measurable surface features of how a member actually types:
// message length, casing, punctuation density, particles, laughter form,
// slang, emoji rate, and language mix. Converted into concrete prompt
// instructions rather than a vague "match their vibe".
//
// Two bounds are enforced:
//   1. Noise (mentions, URLs, code) is stripped before measuring, so
//      statistics reflect speech rather than Discord markup.
//   2. Toxicity is never adopted, regardless of what appears in samples.

import { STYLE_SAMPLE_LIMIT } from "./config.js";

// -------------------- language markers --------------------

const ID_MARKERS = [
  "yang","yg","dan","dn","atau","ato","tapi","tp","karena","krn","kalau","kalo",
  "klo","untuk","utk","dengan","dari","dri","ini","itu","aku","kamu","gue","gw",
  "lu","lo","nggak","ngga","gak","ga","gk","enggak","udah","udh","sudah","sdh",
  "belum","blm","bisa","bs","mau","pengen","pingin","banget","bgt","sih","dong",
  "deh","nih","tuh","kan","kok","aja","saja","gitu","gini","emang","emg","kayak",
  "kyk","kayaknya","kayanya","gimana","gmn","kenapa","lagi","apa","ngapain",
  "ngapa","halo","hai","pagi","siang","sore","malam","makasih","makasi","maaf",
  "tolong","coba","bukan","sekali","doang","juga","masih","harus","perlu","biar",
  "terus","trs","jadi","jd","sama","buat","soalnya","soal","tentang","ttg","di","ke",
];

const EN_MARKERS = [
  "the","and","or","but","because","if","for","with","from","this","that",
  "i","you","we","they","is","are","was","were","have","has","can","will",
  "just","really","very","about","what","why","how","gonna","wanna","kinda",
];

// -------------------- register vocabulary --------------------

const CASUAL_PARTICLES = [
  "sih","dong","deh","nih","tuh","kan","kok","lho","loh","aja","banget","bgt",
  "gitu","gini","emang","emg","kayak","kyk","udah","udh","nggak","ngga","gak",
  "ga","gk","ya","yah","weh","wkwk","bjir","anjir","anjay","sabi","mager",
  "gabut","baper","kepo","gercep","mantul","receh","relate","parah","gila",
];

const EN_CASUAL = [
  "gonna","wanna","kinda","sorta","yeah","yep","yup","nah","lol","lmao","bro",
  "dude","tbh","ngl","idk","imo","fr","lowkey","highkey","vibe","vibes","chill",
];

// Single words only. tokenize() splits on whitespace, so multi-word
// entries here would never match. Phrases live in FORMAL_PHRASES.
const FORMAL_MARKERS = [
  "saya","anda","kami","mohon","apakah","sebagai","demikian","hendaknya",
  "please","kindly","regards","therefore","furthermore","sincerely",
];

const FORMAL_PHRASES = [
  "terima kasih","oleh karena itu","dengan hormat","mohon maaf",
  "mohon bantuan","apakah anda","could you please","i would like",
  "would you mind","i appreciate",
];

const CASUAL_PRONOUNS = ["gue","gw","aq","aku","lu","lo","ente","kamu"];
const FORMAL_PRONOUNS = ["saya","anda","kami"];

// Never mirrored, even if present in samples.
const BLOCKED_TERMS = [
  "anjing","babi","bangsat","kontol","memek","tolol","goblok","idiot","stupid",
  "fuck","shit","bitch","cunt","nigger","faggot","retard",
];

// -------------------- patterns --------------------

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/gu;

const CUSTOM_EMOJI_RE = /<a?:\w+:\d+>/g;
const MENTION_RE = /<[@#][!&]?\d+>/g;
const FENCE_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`]*`/g;
const URL_RE = /https?:\/\/\S+/gi;

// Covers Indonesian wk/kw forms and English ha/he/hi reduplication.
// Only used with String.match(), which is stateless for global regexes.
const LAUGHTER_RE =
  /\b((?:wk)+[wk]*|(?:kw){2,}[kw]*|(?:ha){2,}h?|(?:he){2,}h?|(?:hi){2,}h?|(?:xi){2,}x?|lol|lmao|lmfao|rofl)\b/gi;

// Hoisted so they are not rebuilt per sample.
const ID_SET = new Set(ID_MARKERS);
const EN_SET = new Set(EN_MARKERS);
const FORMAL_SET = new Set(FORMAL_MARKERS);
const PARTICLE_SET = new Set(CASUAL_PARTICLES);
const SLANG_SET = new Set(EN_CASUAL);
const CASUAL_PRONOUN_SET = new Set(CASUAL_PRONOUNS);
const FORMAL_PRONOUN_SET = new Set(FORMAL_PRONOUNS);
const ALL_PRONOUN_SET = new Set([...CASUAL_PRONOUNS, ...FORMAL_PRONOUNS]);

// -------------------- helpers --------------------

function stripNoise(text) {
  return String(text || "")
    .replace(FENCE_RE, " ")
    .replace(INLINE_CODE_RE, " ")
    .replace(URL_RE, " ")
    .replace(CUSTOM_EMOJI_RE, " ")
    .replace(MENTION_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function topEntries(counter, limit) {
  return [...counter.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([token]) => token);
}

function countInto(counter, tokens, set) {
  for (const t of tokens) {
    if (set.has(t)) counter.set(t, (counter.get(t) || 0) + 1);
  }
}

// -------------------- analysis --------------------

export function analyzeSpeechStyle(rawSamples) {
  const samples = (rawSamples || [])
    .map((s) => stripNoise(s))
    .filter((s) => s.length >= 2)
    .slice(-STYLE_SAMPLE_LIMIT);

  if (samples.length < 3) {
    return { sampleCount: samples.length, confident: false };
  }

  let totalChars = 0;
  let letters = 0;
  let lowerLetters = 0;
  let allLowerMessages = 0;
  let exclamations = 0;
  let questions = 0;
  let ellipses = 0;
  let emojiCount = 0;
  let shortMessages = 0;

  let idHits = 0;
  let enHits = 0;
  let formalHits = 0;

  const particleCounts = new Map();
  const slangCounts = new Map();
  const laughterCounts = new Map();
  const pronounCounts = new Map();

  for (const sample of samples) {
    totalChars += sample.length;
    if (sample.length <= 40) shortMessages++;

    const alpha = sample.replace(/[^a-zA-Z]/g, "");
    letters += alpha.length;
    lowerLetters += alpha.replace(/[^a-z]/g, "").length;
    if (alpha.length >= 3 && alpha === alpha.toLowerCase()) allLowerMessages++;

    exclamations += (sample.match(/!/g) || []).length;
    questions += (sample.match(/\?/g) || []).length;
    ellipses += (sample.match(/\.{3,}|…/g) || []).length;

    emojiCount += (sample.match(EMOJI_RE) || []).length;
    emojiCount += (sample.match(CUSTOM_EMOJI_RE) || []).length;

    const tokens = tokenize(sample);
    countInto(particleCounts, tokens, PARTICLE_SET);
    countInto(slangCounts, tokens, SLANG_SET);
    countInto(pronounCounts, tokens, ALL_PRONOUN_SET);

    for (const t of tokens) {
      if (ID_SET.has(t)) idHits++;
      if (EN_SET.has(t)) enHits++;
      if (FORMAL_SET.has(t)) formalHits++;
    }

    // Multi-word formality signals are matched against the raw text.
    const lowerSample = sample.toLowerCase();
    for (const phrase of FORMAL_PHRASES) {
      if (lowerSample.includes(phrase)) formalHits++;
    }

    const laughs = sample.match(LAUGHTER_RE) || [];
    for (const l of laughs) {
      // Preserve the exact form. "wkwk", "wkwkwk", and "wkwkwkwk" are
      // distinct habits and should be mirrored distinctly.
      const key = l.toLowerCase().slice(0, 12);
      laughterCounts.set(key, (laughterCounts.get(key) || 0) + 1);
    }
  }

  const count = samples.length;
  const avgLength = Math.round(totalChars / count);
  const lowerRatio = letters ? lowerLetters / letters : 1;
  const emojiPerMessage = emojiCount / count;

  const casualPronouns = [...pronounCounts.entries()]
    .filter(([p]) => CASUAL_PRONOUN_SET.has(p))
    .sort((a, b) => b[1] - a[1])
    .map(([p]) => p);

  const formalPronounsUsed = [...pronounCounts.keys()].filter((p) =>
    FORMAL_PRONOUN_SET.has(p)
  );

  let language = "mixed";
  if (idHits > enHits * 2) language = "id";
  else if (enHits > idHits * 2) language = "en";

  let casing = "normal";
  if (allLowerMessages / count > 0.6) casing = "lowercase";
  else if (lowerRatio < 0.75) casing = "capitalised";

  let punctuation = "minimal";
  const marksPerMessage = (exclamations + questions + ellipses) / count;
  if (marksPerMessage > 1.6) punctuation = "expressive";
  else if (marksPerMessage > 0.6) punctuation = "normal";

  const casualSignal =
    particleCounts.size + slangCounts.size + casualPronouns.length;

  const formality =
    formalHits > casualSignal && formalPronounsUsed.length
      ? "formal"
      : casualSignal >= 3
      ? "casual"
      : "neutral";

  return {
    sampleCount: count,
    confident: count >= 8,
    language,
    avgLength,
    shortMessageRatio: Number((shortMessages / count).toFixed(2)),
    casing,
    punctuation,
    emojiPerMessage: Number(emojiPerMessage.toFixed(2)),
    formality,
    particles: topEntries(particleCounts, 6).filter(
      (t) => !BLOCKED_TERMS.includes(t)
    ),
    slang: topEntries(slangCounts, 5).filter((t) => !BLOCKED_TERMS.includes(t)),
    laughter: topEntries(laughterCounts, 3),
    pronouns: casualPronouns.slice(0, 2),
    formalPronouns: formalPronounsUsed.slice(0, 2),
  };
}

// -------------------- prompt formatting --------------------

export function formatStyleForPrompt(profile, label = "this user") {
  if (!profile || !profile.confident) return "";

  const lines = [];

  let lengthGuide;
  if (profile.avgLength <= 40 || profile.shortMessageRatio >= 0.7) {
    lengthGuide =
      "They write very short messages. Reply short. One or two sentences is usually correct.";
  } else if (profile.avgLength <= 120) {
    lengthGuide =
      "They write medium-length messages. Keep replies to a short paragraph.";
  } else {
    lengthGuide =
      "They write longer messages. You may go longer, but still cut filler.";
  }

  lines.push(
    `- Typical message length: ~${profile.avgLength} characters. ${lengthGuide}`
  );

  if (profile.language === "id") {
    lines.push("- Language: Indonesian. Reply in Indonesian.");
  } else if (profile.language === "en") {
    lines.push("- Language: English. Reply in English.");
  } else {
    lines.push(
      "- Language: mixed Indonesian and English. Code-switching is normal here; follow whichever they used last."
    );
  }

  if (profile.casing === "lowercase") {
    lines.push("- They type in lowercase. Lowercase is fine for you too in casual replies.");
  } else if (profile.casing === "capitalised") {
    lines.push("- They capitalise normally. Keep normal capitalisation.");
  }

  if (profile.punctuation === "minimal") {
    lines.push("- They barely punctuate. Do not over-punctuate or stack exclamation marks.");
  } else if (profile.punctuation === "expressive") {
    lines.push("- They use expressive punctuation. You may be a little more animated, but never spam !! or ??.");
  }

  if (profile.emojiPerMessage < 0.15) {
    lines.push("- They rarely use emoji. Use emoji sparingly or not at all.");
  } else if (profile.emojiPerMessage > 0.8) {
    lines.push("- They use emoji often. One emoji per message is acceptable when it carries tone.");
  }

  if (profile.particles.length) {
    lines.push(
      `- Their casual particles: ${profile.particles.join(", ")}. Use these naturally, do not force all of them into one reply.`
    );
  }

  if (profile.slang.length) {
    lines.push(`- Their English slang: ${profile.slang.join(", ")}.`);
  }

  if (profile.laughter.length) {
    lines.push(
      `- When amused, they laugh as: ${profile.laughter.join(", ")}. Match that exact form, including its length.`
    );
  }

  if (profile.pronouns.length) {
    lines.push(
      `- They refer to themselves as: ${profile.pronouns.join(", ")}. Address them with the matching register.`
    );
  }

  if (profile.formality === "formal") {
    lines.push("- They are formal. Stay polite and structured, drop the teasing.");
  } else if (profile.formality === "casual") {
    lines.push("- They are casual. Drop formality entirely.");
  }

  return `

[HOW ${label.toUpperCase()} ACTUALLY TYPES - MIRROR THIS]
Derived from ${profile.sampleCount} real messages, with mentions, URLs, and
code stripped out. This describes surface style only. Match it so you sound
like you belong in this conversation.
${lines.join("\n")}

Hard limits on mirroring: never adopt insults, slurs, hostility, or crude
language even if it appears in their messages. Never copy private details
into a different conversation. Style only, not content.`;
}

export function formatServerVibeForPrompt(profile) {
  if (!profile || !profile.confident) return "";

  const bits = [
    `dominant language: ${profile.language}`,
    `formality: ${profile.formality}`,
    `average message length: ~${profile.avgLength} chars`,
  ];

  if (profile.laughter.length) bits.push(`laughter: ${profile.laughter.join(", ")}`);
  if (profile.particles.length) bits.push(`common particles: ${profile.particles.join(", ")}`);

  return `

[SERVER VIBE]
Based on ${profile.sampleCount} messages across this channel: ${bits.join("; ")}.
This is the room's baseline register. Fit into it rather than sounding like
an outside assistant, while still keeping your own character.`;
}

// -------------------- language resolution --------------------

// Per-message detection. Works even for a brand-new user with no stored
// style profile, which is where an earlier version silently defaulted
// to English.
export function detectPromptLanguage(text) {
  const tokens = tokenize(stripNoise(text));

  let idHits = 0;
  let enHits = 0;

  for (const t of tokens) {
    if (ID_SET.has(t)) idHits++;
    if (EN_SET.has(t)) enHits++;
  }

  if (idHits > enHits * 2) return "id";
  if (enHits > idHits * 2) return "en";
  return "mixed";
}

// Fallback chain: current message -> user's usual style -> channel's usual
// language -> explicit neutral instruction. Never silently English.
export function buildLanguageRule(prompt, userStyle, guildStyle) {
  const fromPrompt = detectPromptLanguage(prompt);

  if (fromPrompt !== "mixed") {
    return { code: fromPrompt, source: "the current message" };
  }
  if (userStyle?.confident && userStyle.language !== "mixed") {
    return { code: userStyle.language, source: "their usual style" };
  }
  if (guildStyle?.confident && guildStyle.language !== "mixed") {
    return { code: guildStyle.language, source: "this channel's usual language" };
  }
  return { code: "mixed", source: "fallback" };
}

export function formatLanguageRule(rule) {
  if (rule.code === "id") {
    return `Reply in Indonesian (bahasa Indonesia), determined from ${rule.source}.
Use natural everyday Indonesian, not translated-sounding formal Indonesian.
Keep technical terms in English where that is normal usage: deploy, error,
commit, pooler, intent. Do not translate identifiers or code.
This rule overrides the fact that these instructions are written in English.`;
  }

  if (rule.code === "en") {
    return `Reply in English, determined from ${rule.source}. Keep it natural
and conversational, not corporate.`;
  }

  return `This message is language-neutral (a laugh, an acknowledgement, or a
very short reply). Answer in whichever language this user last used. If that
is unknown, follow the dominant language of this channel. Never fall back to
English merely because these instructions are in English.`;
}