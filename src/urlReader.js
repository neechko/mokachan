// ==================== URL READER (for AI read_url tool) ====================

const FETCH_TIMEOUT_MS = 12000;
const MAX_RAW_BYTES = 250 * 1024; // 250 KB max download
const MAX_TEXT_CHARS = 3500;

function isPrivateOrLocalHost(hostname) {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // Block private IPv4 ranges
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  return false;
}

function normalizeUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Hanya mendukung URL http atau https.");
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error("Akses ke alamat lokal atau jaringan privat ditolak.");
  }

  // Convert GitHub file blob URLs to raw content for cleaner reading
  if (parsed.hostname === "github.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 5 && parts[2] === "blob") {
      const [owner, repo, , branch, ...filePath] = parts;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath.join("/")}`;
    }
  }

  return parsed.toString();
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function extractReadableText(raw, contentType = "") {
  const isHtml =
    contentType.includes("text/html") ||
    /<!doctype html|<html[\s>]/i.test(raw.slice(0, 500));

  if (!isHtml) {
    return raw.trim();
  }

  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim())
    : "";

  const withoutNoise = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ");

  const plain = decodeEntities(withoutNoise.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

  return title ? `Title: ${title}\n\n${plain}` : plain;
}

export async function readUrlContent(rawUrl) {
  try {
    const targetUrl = normalizeUrl(String(rawUrl || "").trim());

    const response = await fetch(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MokachanBot/1.0)",
        Accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      return `Gagal membuka URL (HTTP ${response.status}).`;
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (
      contentType.startsWith("image/") ||
      contentType.startsWith("video/") ||
      contentType.startsWith("audio/") ||
      contentType.includes("application/pdf") ||
      contentType.includes("application/zip")
    ) {
      return `URL berisi file binary (${contentType}) yang tidak bisa dibaca sebagai teks.`;
    }

    const fullText = await response.text();
    const boundedRaw = fullText.slice(0, MAX_RAW_BYTES);
    const extracted = extractReadableText(boundedRaw, contentType);

    if (!extracted) {
      return "Halaman berhasil dibuka tetapi tidak ditemukan konten teks yang bisa dibaca.";
    }

    if (extracted.length > MAX_TEXT_CHARS) {
      return `${extracted.slice(0, MAX_TEXT_CHARS)}\n\n...[konten dipotong karena terlalu panjang]`;
    }

    return extracted;
  } catch (error) {
    return `Gagal membaca URL: ${error.message}`;
  }
}