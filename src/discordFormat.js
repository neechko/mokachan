// ==================== DISCORD OUTPUT FORMATTING ====================
// Deterministic enforcement of Discord-safe Markdown.
// Prompt instructions alone are unreliable: models still emit Markdown
// tables and # headings on long, technical answers. This module rewrites
// them into Discord-native structures before the message is sent.

const FENCE_RE = /^\s*(```|~~~)/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*)$/;
const HR_RE = /^\s{0,3}([-*_])\s*(\1\s*){2,}$/;

function isTableSeparator(line) {
  const t = line.trim();
  if (!t.includes("|") || !t.includes("-")) return false;
  return /^\|?[\s:|-]+\|?$/.test(t);
}

function splitRow(line) {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|")) t = t.slice(0, -1);
  return t.split("|").map((cell) => cell.trim());
}

function renderTableAsList(header, rows) {
  const out = [];
  const columns = Math.max(header.length, ...rows.map((r) => r.length), 0);

  if (!rows.length) {
    for (const h of header) if (h) out.push(`- ${h}`);
    return out;
  }

  for (const row of rows) {
    if (!row.some((c) => c)) continue;

    const label = row[0] || "Item";

    if (columns <= 1) {
      out.push(`- ${label}`);
      continue;
    }

    out.push(`- **${label}**`);

    for (let c = 1; c < columns; c++) {
      const value = row[c] ?? "";
      if (!value) continue;
      const key = header[c] || `Field ${c + 1}`;
      out.push(`  - ${key}: ${value}`);
    }
  }

  return out;
}

// Single pass so code fences are never touched.
function sanitizeMarkdown(text) {
  const lines = text.split("\n");
  const out = [];
  let inFence = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      out.push(line);
      i++;
      continue;
    }

    if (inFence) {
      out.push(line);
      i++;
      continue;
    }

    // Markdown table -> nested bullet list
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const header = splitRow(line);
      i += 2;

      const rows = [];
      while (
        i < lines.length &&
        lines[i].includes("|") &&
        lines[i].trim() !== "" &&
        !FENCE_RE.test(lines[i])
      ) {
        rows.push(splitRow(lines[i]));
        i++;
      }

      const rendered = renderTableAsList(header, rows);
      if (rendered.length) out.push(...rendered);
      continue;
    }

    // Stray separator rows (model emitted a divider without a header)
    if (isTableSeparator(line)) {
      i++;
      continue;
    }

    // # Heading -> **Heading**
    const heading = line.match(HEADING_RE);
    if (heading) {
      const content = heading[2].replace(/\s*#+\s*$/, "").trim();
      out.push(content ? `**${content}**` : "");
      i++;
      continue;
    }

    // Horizontal rules render poorly on Discord
    if (HR_RE.test(line)) {
      i++;
      continue;
    }

    out.push(line);
    i++;
  }

  return out.join("\n");
}

export function formatForDiscord(text) {
  if (!text) return "";

  let result = String(text).replace(/\r\n/g, "\n");
  result = sanitizeMarkdown(result);
  result = result.replace(/\n{3,}/g, "\n\n");

  return result.trim();
}

// Splits on line boundaries and keeps code fences balanced across chunks.
export function splitForDiscord(text, limit = 1800) {
  const safeLimit = Math.max(200, limit);
  if (text.length <= safeLimit) return [text];

  const lines = text.split("\n");
  const chunks = [];

  let current = "";
  let fenceOpen = false;
  let fenceToken = "```";

  const pushCurrent = () => {
    if (!current) return;
    let body = current;
    if (fenceOpen) body += `\n${fenceToken}`;
    chunks.push(body);
    current = fenceOpen ? `${fenceToken}\n` : "";
  };

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE);

    // A single line longer than the limit: hard-split it.
    if (line.length > safeLimit - 20) {
      pushCurrent();
      let rest = line;
      while (rest.length > safeLimit - 20) {
        chunks.push(rest.slice(0, safeLimit - 20));
        rest = rest.slice(safeLimit - 20);
      }
      current += rest + "\n";
      continue;
    }

    if (current.length + line.length + 1 > safeLimit) {
      pushCurrent();
    }

    current += line + "\n";

    if (fenceMatch) {
      fenceOpen = !fenceOpen;
      fenceToken = fenceMatch[1];
    }
  }

  if (current.trim()) {
    chunks.push(fenceOpen ? current + fenceToken : current);
  }

  return chunks.map((c) => c.trimEnd()).filter(Boolean);
}