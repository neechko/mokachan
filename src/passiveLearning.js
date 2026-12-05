// ==================== PASSIVE LEARNING ====================
// This is what makes Moka "know" every member on the server, not just
// whoever has called the `mokachan` command before. How it works:
//
// 1. Every ORDINARY message (not a command or direct bot mention) in any
//    channel gets buffered per user (`passive_chat_buffer`).
// 2. Once that user's buffer reaches PASSIVE_LEARN_BATCH_SIZE messages,
//    ONE AI call summarizes it into an update to the summary + facts in
//    `companion_memory` -- the SAME table used by the `mokachan` command,
//    so the profile stays unified, and awards passive relationship XP.
// 3. This NEVER replies to the channel -- it's purely learning quietly
//    in the background.

import {
  PASSIVE_LEARN_BATCH_SIZE,
  PASSIVE_LEARN_MIN_LENGTH,
  PREFIX,
  BOT_NAME,
  MAX_FACTS,
  AI_BACKGROUND_MODELS,
} from "./config.js";
import {
  addPassiveMessage,
  getPassiveBuffer,
  getPassiveBufferCount,
  clearPassiveBuffer,
  getOrCreateCompanion,
  saveCompanion,
} from "./database.js";
import { callAi } from "./aiClient.js";
import { calculateRelationshipGain } from "./relationship.js";

// Guard so one user isn't processed twice at the same time if two of
// their messages happen to hit the batch threshold almost simultaneously.
const learningLocks = new Set();

function safeParseFacts(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Called on EVERY incoming message (from index.js). Returns early if
// the message is a command / direct mention / empty / too short.
export async function recordPassiveMessage(msg) {
  if (!msg.guild || msg.author.bot) return;

  const content = msg.content.trim();
  if (!content) return;

  // Commands (starting with the bot's prefix) already have their own
  // learning path via companion.js when the AI replies -- don't
  // double-process them here.
  if (content.toLowerCase().startsWith(PREFIX.toLowerCase())) return;

  // Direct @mentions to the bot also trigger the AI command path.
  const botId = msg.client?.user?.id;
  if (botId && (content.startsWith(`<@${botId}>`) || content.startsWith(`<@!${botId}>`))) {
    return;
  }

  if (content.length < PASSIVE_LEARN_MIN_LENGTH) return;

  await addPassiveMessage(msg.author.id, content);

  const count = await getPassiveBufferCount(msg.author.id);
  if (count < PASSIVE_LEARN_BATCH_SIZE) return;

  if (learningLocks.has(msg.author.id)) return;
  learningLocks.add(msg.author.id);

  try {
    await learnFromBuffer(msg.author.id);
  } catch (error) {
    console.error("Failed to learn from ordinary chat:", error.message);
  } finally {
    learningLocks.delete(msg.author.id);
  }
}

async function learnFromBuffer(userId) {
  const buffered = await getPassiveBuffer(userId);
  if (!buffered.length) return;

  const lastId = buffered[buffered.length - 1].id;
  const state = await getOrCreateCompanion(userId);
  const oldFacts = safeParseFacts(state.facts);

  const messages = [
    {
      role: "system",
      content: `
Kamu adalah sistem PERINGKAS MEMORI diam-diam untuk AI companion bernama ${BOT_NAME} di server Discord tongkrongan privat.
Kamu diberi potongan CHAT BIASA seorang user di server Discord -- ini
BUKAN percakapan langsung dia dengan ${BOT_NAME}, cuma obrolan dia
dengan teman-temannya yang "didengar" secara pasif.

Tugasmu: perbarui ringkasan singkat (maksimal 3 kalimat) dan daftar
"fakta" pendek (maksimal ${MAX_FACTS} item) tentang kepribadian, minat,
game/hobi yang sering dibahas, inside joke, atau gaya bicara user ini,
digabung dengan yang sudah diketahui sebelumnya. Fokus ke pola/minat
yang konsisten dan berulang.

JANGAN simpan informasi sensitif berbahaya (alamat rumah lengkap, nomor HP/KTP,
password, atau data rahasia pribadi) walau ada disebut di teks -- lewati saja.

Balas HANYA dengan JSON valid, tanpa markdown, format persis:
{"summary": "...", "facts": ["...", "..."]}
      `.trim(),
    },
    {
      role: "user",
      content: `
Ringkasan lama:
${state.summary || "(kosong)"}

Fakta lama:
${oldFacts.length ? oldFacts.join(", ") : "(kosong)"}

Potongan chat biasa user ini (urut waktu, tanpa konteks lawan bicara):
${buffered.map((row) => `- ${row.content}`).join("\n")}
      `.trim(),
    },
  ];

  // Pakai model background + temperature rendah agar output JSON stabil & hemat kuota
  const outcome = await callAi(messages, {
    models: AI_BACKGROUND_MODELS,
    useTools: false,
    temperature: 0.3,
  });

  if (!outcome) {
    await clearPassiveBuffer(userId, lastId);
    return;
  }

  try {
    const cleaned = outcome.result.replace(/```json|```/gi, "").trim();
    const parsed = JSON.parse(cleaned);

    const gain = calculateRelationshipGain(state, "", "", {
      source: "passive",
    });

    const clamp = (v) => Math.max(0, Math.min(100, v));
    const newXp = (Number(state.relationship_xp) || 0) + gain.xp;
    const newFamiliarity = clamp(
      (Number(state.familiarity) || 0) + gain.familiarityDelta
    );

    const patch = {
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : state.summary,
      facts: JSON.stringify(
        Array.isArray(parsed.facts)
          ? parsed.facts
              .filter((f) => typeof f === "string")
              .slice(0, MAX_FACTS)
          : oldFacts
      ),
      relationship_xp: newXp,
      familiarity: newFamiliarity,
      xp_day: gain.dayXp,
      xp_day_date: gain.dayDate,
    };

    if (gain.xp > 0) {
      patch.last_interaction_at = gain.now;
    }

    await saveCompanion(userId, patch);
  } catch (error) {
    console.error("Gagal parse hasil belajar pasif:", error.message);
  }

  await clearPassiveBuffer(userId, lastId);
}