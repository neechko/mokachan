// ==================== ATTACHMENT & VISUAL CONTEXT READER ====================
// Extracts images (resized + base64 data URIs), embed images, profile avatars
// when requested, and text/code/log files from incoming & replied messages.

const FETCH_TIMEOUT_MS = 12000;
const TARGET_MAX_IMAGE_BYTES = 950 * 1024;
const HARD_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_BYTES = 100 * 1024;
const MAX_CHARS_PER_FILE = 4000;
const MAX_TOTAL_TEXT_CHARS = 8000;
const MAX_IMAGES = 3;
const MAX_TEXT_FILES = 3;

const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif)$/i;

const TEXT_EXTENSIONS =
  /\.(txt|log|json|js|mjs|cjs|ts|tsx|jsx|py|md|csv|yml|yaml|sql|html|css|xml|sh|ps1|bat|go|rs|java|c|cpp|h|hpp|ini|toml|cfg|conf)$/i;

const AVATAR_INTENT_RE =
  /\b(foto\s*profil\w*|foto\s*profile\w*|profile\s*pic\w*|pfp|pp|avatar|ava|foto\s*akun|icon\s*profil\w*)\b/i;

function isImageAttachment(att) {
  const ct = (att.contentType || "").toLowerCase();
  if (ct.startsWith("image/")) return true;
  return IMAGE_EXTENSIONS.test(att.name || "");
}

function isTextAttachment(att) {
  const ct = (att.contentType || "").toLowerCase();
  if (
    ct.startsWith("text/") ||
    ct.includes("application/json") ||
    ct.includes("application/xml") ||
    ct.includes("application/javascript") ||
    ct.includes("application/x-yaml")
  ) {
    return true;
  }
  return TEXT_EXTENSIONS.test(att.name || "");
}

function normalizeImageMime(rawMime, fileName = "") {
  const clean = String(rawMime || "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (clean === "image/png") return "image/png";
  if (clean === "image/webp") return "image/webp";
  if (clean === "image/jpeg" || clean === "image/jpg") return "image/jpeg";

  if (/\.png$/i.test(fileName)) return "image/png";
  if (/\.webp$/i.test(fileName)) return "image/webp";
  return "image/jpeg";
}

function buildResizedProxyUrl(proxyUrl, width = 1024) {
  if (!proxyUrl) return null;
  try {
    const u = new URL(proxyUrl);
    u.searchParams.set("width", String(width));
    u.searchParams.set("height", String(width));
    return u.toString();
  } catch {
    return null;
  }
}

async function tryDownloadBuffer(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) return null;
    return {
      arrayBuffer,
      contentType: res.headers.get("content-type") || "",
    };
  } catch {
    return null;
  }
}

async function fetchUrlAsDataUri(url, fallbackMime = "image/png", fileName = "") {
  const downloaded = await tryDownloadBuffer(url);
  if (!downloaded) return null;
  if (downloaded.arrayBuffer.byteLength > HARD_MAX_IMAGE_BYTES) return null;

  const mime = normalizeImageMime(
    downloaded.contentType || fallbackMime,
    fileName
  );
  const base64 = Buffer.from(downloaded.arrayBuffer).toString("base64");
  return `data:${mime};base64,${base64}`;
}

async function fetchImageAsDataUri(att) {
  if (!att?.url && !att?.proxyURL) return null;

  const candidates = [];

  if (att.proxyURL && (!att.size || att.size > TARGET_MAX_IMAGE_BYTES)) {
    const resized = buildResizedProxyUrl(att.proxyURL, 1024);
    if (resized) candidates.push(resized);
  }

  if (att.proxyURL) candidates.push(att.proxyURL);
  if (att.url && att.url !== att.proxyURL) candidates.push(att.url);

  for (const candidateUrl of candidates) {
    const dataUri = await fetchUrlAsDataUri(
      candidateUrl,
      att.contentType,
      att.name || ""
    );
    if (dataUri) return dataUri;
  }

  return att.proxyURL || att.url || null;
}

async function fetchTextAttachment(att, sourceLabel) {
  if (!att?.url) return null;

  try {
    const res = await fetch(att.url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;

    const raw = await res.text();
    const bounded = raw.slice(0, MAX_TEXT_BYTES).trim();
    if (!bounded) return null;

    const clipped =
      bounded.length > MAX_CHARS_PER_FILE
        ? `${bounded.slice(0, MAX_CHARS_PER_FILE)}\n...[dipotong karena terlalu panjang]`
        : bounded;

    const fileName = att.name || "attachment.txt";
    return `[Lampiran File (${sourceLabel}): ${fileName}]\n\`\`\`\n${clipped}\n\`\`\``;
  } catch {
    return null;
  }
}

async function resolveAvatarVisualContext(msg, refMsg) {
  const content = String(msg?.content || "");
  if (!AVATAR_INTENT_RE.test(content)) return null;

  const botId = msg?.client?.user?.id;
  const mentionedNonBot = [...(msg?.mentions?.users?.values() || [])].find(
    (u) => u.id !== botId && u.id !== msg.author.id
  );

  let targetUser = null;
  let targetMember = null;

  if (mentionedNonBot) {
    targetUser = mentionedNonBot;
    targetMember = msg.guild
      ? await msg.guild.members.fetch(mentionedNonBot.id).catch(() => null)
      : null;
  } else if (
    refMsg?.author &&
    refMsg.author.id !== botId &&
    refMsg.author.id !== msg.author.id &&
    /\b(dia|nya|itu|ini|orang\s*ini|punyanya)\b/i.test(content)
  ) {
    targetUser = refMsg.author;
    targetMember = refMsg.member || null;
  } else {
    targetUser = msg.author;
    targetMember = msg.member || null;
  }

  if (!targetUser) return null;

  const avatarUrl =
    targetMember?.displayAvatarURL?.({ extension: "png", size: 512 }) ||
    targetUser.displayAvatarURL?.({ extension: "png", size: 512 });

  if (!avatarUrl) return null;

  const dataUri = await fetchUrlAsDataUri(avatarUrl, "image/png", "avatar.png");
  if (!dataUri) return null;

  const displayName =
    targetMember?.displayName ||
    targetUser.globalName ||
    targetUser.username ||
    "User";

  return {
    dataUri,
    contextNote: `[Konteks Visual Otomatis: Gambar yang dilampirkan ini adalah foto profil (avatar) Discord milik ${displayName} (@${targetUser.username}). Nilai dan komentari langsung gambar avatar ini sesuai permintaan user.]`,
  };
}

export async function extractMessageAttachments(msg) {
  const candidates = [];
  const embedImageUrls = [];
  let refMsg = null;

  if (msg?.attachments?.size > 0) {
    for (const att of msg.attachments.values()) {
      candidates.push({ att, sourceLabel: "pesan ini" });
    }
  }

  if (msg?.reference?.messageId && typeof msg.fetchReference === "function") {
    try {
      refMsg = await msg.fetchReference().catch(() => null);
      if (refMsg?.attachments?.size > 0) {
        for (const att of refMsg.attachments.values()) {
          candidates.push({ att, sourceLabel: "pesan yang di-reply" });
        }
      }
      if (refMsg?.embeds?.length > 0) {
        for (const emb of refMsg.embeds) {
          const imgUrl = emb.image?.url || emb.thumbnail?.url;
          if (imgUrl && /^https?:\/\//i.test(imgUrl)) {
            embedImageUrls.push(imgUrl);
          }
        }
      }
    } catch {
      // Ignore inaccessible reference
    }
  }

  const avatarContext = await resolveAvatarVisualContext(msg, refMsg);

  const imageCandidates = [];
  const textCandidates = [];

  for (const item of candidates) {
    if (isImageAttachment(item.att) && imageCandidates.length < MAX_IMAGES) {
      imageCandidates.push(item);
    } else if (isTextAttachment(item.att) && textCandidates.length < MAX_TEXT_FILES) {
      textCandidates.push(item);
    }
  }

  const [resolvedImages, resolvedEmbedImages, resolvedTexts] = await Promise.all([
    Promise.all(imageCandidates.map((item) => fetchImageAsDataUri(item.att))),
    Promise.all(
      embedImageUrls
        .slice(0, MAX_IMAGES)
        .map((url) => fetchUrlAsDataUri(url, "image/png", "embed.png"))
    ),
    Promise.all(
      textCandidates.map((item) =>
        fetchTextAttachment(item.att, item.sourceLabel)
      )
    ),
  ]);

  const imageUrls = [
    ...(avatarContext ? [avatarContext.dataUri] : []),
    ...resolvedImages.filter(Boolean),
    ...resolvedEmbedImages.filter(Boolean),
  ].slice(0, MAX_IMAGES);

  const textBlocks = [];
  let totalChars = 0;

  if (avatarContext?.contextNote) {
    textBlocks.push(avatarContext.contextNote);
    totalChars += avatarContext.contextNote.length;
  }

  for (const block of resolvedTexts) {
    if (!block) continue;
    if (totalChars + block.length > MAX_TOTAL_TEXT_CHARS) break;
    textBlocks.push(block);
    totalChars += block.length;
  }

  return { imageUrls, textBlocks };
}