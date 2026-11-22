import {
  analyzeSpeechStyle,
  detectPromptLanguage,
  buildLanguageRule,
  formatLanguageRule,
} from "../src/speechStyle.js";

let failures = 0;

function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) console.log(`      expected: ${expected}\n      actual:   ${actual}`);
}

console.log("--- laughter extraction ---");
const laughSamples = [
  "wkwkwk lucu banget",
  "anjir wkwkwk",
  "wkwkwk iya sih",
  "gw ketawa wkwkwk",
  "wkwkwk parah",
  "receh wkwkwk",
  "wkwkwk again",
  "wkwkwk stop",
  "wkwkwk pls",
  "wkwkwk ok",
];
const laughProfile = analyzeSpeechStyle(laughSamples);
check("wkwkwk detected", laughProfile.laughter.includes("wkwkwk"), true);

const mixedLaugh = analyzeSpeechStyle([
  "hahaha iya","hahaha bener","hahaha lucu","hahaha stop","hahaha pls",
  "hahaha ok","hahaha lagi","hahaha apa","hahaha nah","hahaha ya",
]);
check("hahaha detected", mixedLaugh.laughter.includes("hahaha"), true);

console.log("\n--- per-message language ---");
check("lagi apa -> id", detectPromptLanguage("lagi apa"), "id");
check("halo -> id", detectPromptLanguage("halo"), "id");
check("long id -> id", detectPromptLanguage("gw mau push rank tapi lag parah"), "id");
check("english -> en", detectPromptLanguage("what is the difference between let and var"), "en");
check("neutral -> mixed", detectPromptLanguage("wkwk"), "mixed");

console.log("\n--- fallback chain ---");
check(
  "neutral falls back to user profile",
  buildLanguageRule("wkwk", { confident: true, language: "id" }, null).code,
  "id"
);
check(
  "neutral falls back to guild",
  buildLanguageRule("ok", null, { confident: true, language: "id" }).code,
  "id"
);
check(
  "no data stays mixed",
  buildLanguageRule("ok", null, null).code,
  "mixed"
);
check(
  "explicit prompt beats profile",
  buildLanguageRule("explain how this works", { confident: true, language: "id" }, null).code,
  "en"
);

console.log("\n--- rule text ---");
check(
  "id rule names Indonesian",
  formatLanguageRule({ code: "id", source: "test" }).includes("Indonesian"),
  true
);
check(
  "mixed rule forbids English default",
  formatLanguageRule({ code: "mixed", source: "test" }).includes("Never fall back to"),
  true
);

console.log("\n--- Indonesian register features ---");
const casual = analyzeSpeechStyle([
  "gw lagi mager sih","lu mau ikut ga","anjir parah banget","wkwk receh",
  "nih liat deh","kok gitu ya","emang bisa?","kayaknya sih iya",
  "udah lah santai","dong bantuin",
]);
check("casual detected", casual.formality, "casual");
check("language id", casual.language, "id");
check("particles captured", casual.particles.length > 0, true);
check("pronoun gw captured", casual.pronouns.includes("gw"), true);

const formal = analyzeSpeechStyle([
  "saya ingin bertanya apakah fitur ini sudah tersedia",
  "mohon informasinya terima kasih",
  "saya kurang paham bagian tersebut",
  "apakah ada dokumentasi resmi",
  "saya sudah mencoba namun belum berhasil",
  "terima kasih atas bantuannya",
  "saya akan coba kembali",
  "mohon dijelaskan lebih lanjut",
  "apakah memungkinkan untuk diubah",
  "saya menunggu konfirmasi",
]);
check("formal detected", formal.formality, "formal");

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : failures + " CHECK(S) FAILED"}`);
process.exit(failures === 0 ? 0 : 1);