import { escapeRegex, nameMatchesPrompt } from "../src/companion.js";
import { formatForDiscord, splitForDiscord } from "../src/discordFormat.js";

let failures = 0;

function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) console.log(`      expected: ${expected}\n      actual:   ${actual}`);
}

console.log("--- regex integrity ---");
check("escapeRegex escapes dots", escapeRegex("a.b"), "a\\.b");
check("escapeRegex escapes parens", escapeRegex("a(b)"), "a\\(b\\)");
check("name matches as whole word", nameMatchesPrompt("Mero", "halo Mero apa kabar"), true);
check("name rejects substring", nameMatchesPrompt("Mero", "Meronesia"), false);
check("name is case insensitive", nameMatchesPrompt("Mero", "HAI MERO"), true);
check("name with regex chars", nameMatchesPrompt("Me.ro", "hi Me.ro"), true);
check("name with regex chars is literal", nameMatchesPrompt("Me.ro", "hi Mexro"), false);

console.log("\n--- table conversion ---");
const table = [
  "| Model | Speed | Cost |",
  "|---|---|---|",
  "| Ultra | slow | high |",
  "| Nano | fast | low |",
].join("\n");

const converted = formatForDiscord(table);
check("no pipes remain", converted.includes("|"), false);
check("row label bolded", converted.includes("- **Ultra**"), true);
check("column mapped", converted.includes("  - Speed: slow"), true);

console.log("\n--- headings and rules ---");
check("heading converted", formatForDiscord("## Summary"), "**Summary**");
check("hr removed", formatForDiscord("a\n---\nb"), "a\nb");

console.log("\n--- code fence preserved ---");
const fenced = "```\n| a | b |\n|---|---|\n```";
check("fence content untouched", formatForDiscord(fenced), fenced);

console.log("\n--- chunking ---");
const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join("\n");
const chunks = splitForDiscord(long, 300);
check("all chunks within limit", chunks.every((c) => c.length <= 300), true);
check("no content lost", chunks.join("\n").split("\n").length, 400);

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : failures + " CHECK(S) FAILED"}`);
process.exit(failures === 0 ? 0 : 1);