import postgres from "postgres";
import { HISTORY_COUNT, HISTORY_RETAIN_COUNT } from "./config.js";

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is not set in .env. Add your Neon PostgreSQL connection string."
  );
}

const sql = postgres(DATABASE_URL, {
  max: 1,
  idle_timeout: 20,
  connect_timeout: 30,
  prepare: false,
  ssl: "require",
  onnotice: (notice) => {
    if (process.env.DEBUG_MODE === "true") {
      console.log("[PG NOTICE]", notice.message);
    }
  },
});

function iso(value) {
  if (!value) return null;
  return new Date(value).toISOString();
}

function toNumber(value, fallback = 0) {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeAnilistId(value) {
  if (value === null || value === undefined) return null;
  const str = String(value);
  return /^\d+$/.test(str) ? Number(str) : str;
}

function resolveCharacterId(character) {
  const candidate =
    character?.anilistId ??
    character?.id ??
    `${character?.source || "card"}:${character?.name || "unknown"}`;
  return String(candidate);
}

function mapSpawn(row) {
  if (!row) return row;
  return {
    ...row,
    anilist_id: normalizeAnilistId(row.anilist_id),
    last_spawn_at: iso(row.last_spawn_at),
    spawned_at: iso(row.spawned_at),
  };
}

export async function initDB() {
  await sql`
    CREATE TABLE IF NOT EXISTS history (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT,
      prompt TEXT,
      response TEXT,
      created_at TIMESTAMPTZ,
      model TEXT
    )
  `;

  // ==================== TOKEN USAGE TRACKING ====================
  await sql`
    CREATE TABLE IF NOT EXISTS token_usage (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT,
      channel_id TEXT,
      guild_id TEXT,
      model TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL,
      completion_tokens INTEGER NOT NULL,
      total_tokens INTEGER NOT NULL,
      cost_usd NUMERIC(10, 6),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_token_usage_user_created
    ON token_usage (user_id, created_at)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_token_usage_created
    ON token_usage (created_at)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_token_usage_model_created
    ON token_usage (model, created_at)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS channel_message_log (
      id BIGSERIAL PRIMARY KEY,
      guild_id TEXT,
      channel_id TEXT NOT NULL,
      message_id TEXT UNIQUE,
      author_id TEXT,
      author_name TEXT,
      is_bot BOOLEAN NOT NULL DEFAULT FALSE,
      content TEXT,
      reply_to_message_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_channel_log_channel_id_id
    ON channel_message_log (channel_id, id DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_history_user_id_id
    ON history (user_id, id DESC)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS model_usage_stats (
      model TEXT PRIMARY KEY,
      success_count INTEGER DEFAULT 0,
      fail_count INTEGER DEFAULT 0
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS companion_memory (
      user_id TEXT PRIMARY KEY,
      nickname TEXT DEFAULT '',
      affection INTEGER DEFAULT 0,

      relationship_xp INTEGER NOT NULL DEFAULT 0,
      trust INTEGER NOT NULL DEFAULT 0,
      comfort INTEGER NOT NULL DEFAULT 0,
      familiarity INTEGER NOT NULL DEFAULT 0,
      interaction_count INTEGER NOT NULL DEFAULT 0,
      last_interaction_at TIMESTAMPTZ,
      xp_day INTEGER NOT NULL DEFAULT 0,
      xp_day_date TEXT NOT NULL DEFAULT '',

      summary TEXT DEFAULT '',
      facts TEXT DEFAULT '[]',
      last_prompt TEXT DEFAULT '',
      last_response TEXT DEFAULT '',
      turns_since_summary INTEGER DEFAULT 0,
      favorite_card_id BIGINT,
      updated_at TIMESTAMPTZ
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS channel_spawn (
      channel_id TEXT PRIMARY KEY,
      last_spawn_at TIMESTAMPTZ,
      anilist_id TEXT,
      name TEXT,
      series TEXT,
      image_url TEXT,
      rarity TEXT,
      spawned_at TIMESTAMPTZ
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS character_claims (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT,
      anilist_id TEXT,
      name TEXT,
      series TEXT,
      image_url TEXT,
      rarity TEXT,
      source TEXT DEFAULT 'unknown',
      claimed_at TIMESTAMPTZ
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_character_claims_user_id_id
    ON character_claims (user_id, id DESC)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS bot_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS passive_chat_buffer (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT,
      content TEXT,
      created_at TIMESTAMPTZ
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_passive_chat_buffer_user_id_id
    ON passive_chat_buffer (user_id, id ASC)
  `;

  // ==================== REMINDERS ====================
  await sql`
    CREATE TABLE IF NOT EXISTS reminders (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      guild_id TEXT,
      message TEXT NOT NULL,
      remind_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      sent BOOLEAN NOT NULL DEFAULT FALSE
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_reminders_due
    ON reminders (sent, remind_at)
  `;

  // Legacy & schema migrations
  await sql`ALTER TABLE character_claims ALTER COLUMN anilist_id TYPE TEXT`;
  await sql`ALTER TABLE character_claims ALTER COLUMN anilist_id DROP NOT NULL`;
  await sql`ALTER TABLE channel_spawn ALTER COLUMN anilist_id TYPE TEXT`;
  await sql`ALTER TABLE bot_settings ALTER COLUMN value DROP NOT NULL`;

  await sql`
    ALTER TABLE character_claims
    ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'unknown'
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS relationship_xp INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS trust INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS comfort INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS familiarity INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS interaction_count INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS last_interaction_at TIMESTAMPTZ
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS xp_day INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS xp_day_date TEXT NOT NULL DEFAULT ''
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS speech_style TEXT NOT NULL DEFAULT ''
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS style_sample_count INTEGER NOT NULL DEFAULT 0
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS favorite_card_id BIGINT
  `;

  return sql;
}

// ==================== SETTINGS ====================

export async function getSetting(key) {
  const rows = await sql`
    SELECT value FROM bot_settings WHERE key = ${key}
  `;
  return rows[0]?.value ?? null;
}

export async function setSetting(key, value) {
  await sql`
    INSERT INTO bot_settings (key, value)
    VALUES (${key}, ${value ?? null})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
}

// ==================== REMINDERS ====================

export async function createReminder({ userId, channelId, guildId, message, remindAt }) {
  const rows = await sql`
    INSERT INTO reminders (user_id, channel_id, guild_id, message, remind_at)
    VALUES (${userId}, ${channelId}, ${guildId ?? null}, ${message}, ${new Date(remindAt)})
    RETURNING id, remind_at
  `;
  return rows[0];
}

export async function getDueReminders(limit = 20) {
  const rows = await sql`
    SELECT id, user_id, channel_id, guild_id, message, remind_at
    FROM reminders
    WHERE sent = FALSE AND remind_at <= NOW()
    ORDER BY remind_at ASC
    LIMIT ${limit}
  `;
  return rows.map((r) => ({
    ...r,
    id: toNumber(r.id),
    remind_at: iso(r.remind_at),
  }));
}

export async function markReminderSent(id) {
  await sql`
    UPDATE reminders SET sent = TRUE WHERE id = ${id}
  `;
}

// ==================== HISTORY (for the AI feature) ====================

export async function getRelevantHistory(client, notifyChannelId, userId, replyMsgId) {
  const extraHistory = [];

  if (replyMsgId) {
    try {
      const repliedMsg = await client.channels.cache
        .get(notifyChannelId)
        ?.messages.fetch(replyMsgId);

      if (repliedMsg && repliedMsg.author.id === client.user.id) {
        const rows = await sql`
          SELECT prompt, response, model
          FROM history
          WHERE response = ${repliedMsg.content}
          LIMIT 1
        `;

        if (rows[0]) {
          extraHistory.push(rows[0]);
        }
      }
    } catch (error) {
      console.error("Failed to fetch reply history:", error.message);
    }
  }

  const historyRows = await sql`
    SELECT prompt, response, model
    FROM history
    WHERE user_id = ${userId}
    ORDER BY id DESC
    LIMIT ${HISTORY_COUNT}
  `;

  return [...historyRows.reverse(), ...extraHistory];
}

export async function saveHistory(userId, prompt, result, model) {
  if (result.length > 10000) return;

  await sql`
    INSERT INTO history (user_id, prompt, response, created_at, model)
    VALUES (${userId}, ${prompt}, ${result}, ${new Date()}, ${model})
  `;

  await sql`
    DELETE FROM history
    WHERE user_id = ${userId}
      AND id NOT IN (
        SELECT id FROM history
        WHERE user_id = ${userId}
        ORDER BY id DESC
        LIMIT ${HISTORY_RETAIN_COUNT}
      )
  `;
}

export async function getRecentHistory(userId, limit = 5) {
  const rows = await sql`
    SELECT prompt, response, created_at
    FROM history
    WHERE user_id = ${userId}
    ORDER BY id DESC
    LIMIT ${limit}
  `;

  return rows.map((row) => ({
    ...row,
    created_at: iso(row.created_at),
  }));
}

export async function clearHistory(userId) {
  await sql`DELETE FROM history WHERE user_id = ${userId}`;
}

// ==================== COMPANION MEMORY ====================

const DEFAULT_COMPANION = {
  nickname: "",
  affection: 0,

  relationship_xp: 0,
  trust: 0,
  comfort: 0,
  familiarity: 0,
  interaction_count: 0,
  last_interaction_at: null,
  xp_day: 0,
  xp_day_date: "",

  summary: "",
  facts: "[]",
  last_prompt: "",
  last_response: "",
  turns_since_summary: 0,
  favorite_card_id: null,
};

export async function getOrCreateCompanion(userId) {
  const rows = await sql`
    SELECT * FROM companion_memory WHERE user_id = ${userId}
  `;

  if (rows[0]) {
    return {
      ...rows[0],
      favorite_card_id: rows[0].favorite_card_id
        ? toNumber(rows[0].favorite_card_id)
        : null,
      updated_at: iso(rows[0].updated_at),
      last_interaction_at: iso(rows[0].last_interaction_at),
    };
  }

  await sql`
    INSERT INTO companion_memory (
      user_id,
      nickname,
      affection,
      relationship_xp,
      trust,
      comfort,
      familiarity,
      interaction_count,
      last_interaction_at,
      xp_day,
      xp_day_date,
      summary,
      facts,
      last_prompt,
      last_response,
      turns_since_summary,
      favorite_card_id,
      updated_at
    )
    VALUES (
      ${userId},
      ${DEFAULT_COMPANION.nickname},
      ${DEFAULT_COMPANION.affection},
      ${DEFAULT_COMPANION.relationship_xp},
      ${DEFAULT_COMPANION.trust},
      ${DEFAULT_COMPANION.comfort},
      ${DEFAULT_COMPANION.familiarity},
      ${DEFAULT_COMPANION.interaction_count},
      ${DEFAULT_COMPANION.last_interaction_at},
      ${DEFAULT_COMPANION.xp_day},
      ${DEFAULT_COMPANION.xp_day_date},
      ${DEFAULT_COMPANION.summary},
      ${DEFAULT_COMPANION.facts},
      ${DEFAULT_COMPANION.last_prompt},
      ${DEFAULT_COMPANION.last_response},
      ${DEFAULT_COMPANION.turns_since_summary},
      ${DEFAULT_COMPANION.favorite_card_id},
      ${new Date()}
    )
  `;

  return { user_id: userId, ...DEFAULT_COMPANION };
}

export async function saveCompanion(userId, patch) {
  const current = await getOrCreateCompanion(userId);
  const merged = { ...current, ...patch };

  await sql`
    UPDATE companion_memory SET
      nickname = ${merged.nickname},
      affection = ${merged.affection},
      relationship_xp = ${merged.relationship_xp},
      trust = ${merged.trust},
      comfort = ${merged.comfort},
      familiarity = ${merged.familiarity},
      interaction_count = ${merged.interaction_count},
      last_interaction_at = ${merged.last_interaction_at},
      xp_day = ${merged.xp_day},
      xp_day_date = ${merged.xp_day_date},
      summary = ${merged.summary},
      facts = ${merged.facts},
      last_prompt = ${merged.last_prompt},
      last_response = ${merged.last_response},
      turns_since_summary = ${merged.turns_since_summary},
      favorite_card_id = ${merged.favorite_card_id ?? null},
      updated_at = ${new Date()}
    WHERE user_id = ${userId}
  `;
}

export async function resetCompanion(userId) {
  await sql`DELETE FROM companion_memory WHERE user_id = ${userId}`;
}

export async function getCompanionPublicInfo(userId) {
  const rows = await sql`
    SELECT
      user_id,
      nickname,
      affection,
      relationship_xp,
      trust,
      comfort,
      familiarity,
      summary,
      facts,
      favorite_card_id
    FROM companion_memory
    WHERE user_id = ${userId}
  `;

  return rows[0];
}

// ==================== CHARACTER SPAWN & COLLECTION ====================

export async function getActiveSpawn(channelId) {
  const rows = await sql`
    SELECT * FROM channel_spawn WHERE channel_id = ${channelId}
  `;

  return mapSpawn(rows[0]);
}

export async function setSpawn(channelId, character) {
  const now = new Date();
  const resolvedId = resolveCharacterId(character);

  await sql`
    INSERT INTO channel_spawn (
      channel_id, last_spawn_at, anilist_id, name, series,
      image_url, rarity, spawned_at
    )
    VALUES (
      ${channelId}, ${now}, ${resolvedId}, ${character.name}, ${character.series},
      ${character.image || null}, ${character.rarity || "Common"}, ${now}
    )
    ON CONFLICT (channel_id) DO UPDATE SET
      last_spawn_at = EXCLUDED.last_spawn_at,
      anilist_id = EXCLUDED.anilist_id,
      name = EXCLUDED.name,
      series = EXCLUDED.series,
      image_url = EXCLUDED.image_url,
      rarity = EXCLUDED.rarity,
      spawned_at = EXCLUDED.spawned_at
  `;
}

export async function touchSpawnTimer(channelId) {
  await sql`
    INSERT INTO channel_spawn (channel_id, last_spawn_at)
    VALUES (${channelId}, ${new Date()})
    ON CONFLICT (channel_id) DO NOTHING
  `;
}

export async function clearSpawn(channelId) {
  await sql`
    UPDATE channel_spawn
    SET anilist_id = NULL, name = NULL, series = NULL,
        image_url = NULL, rarity = NULL
    WHERE channel_id = ${channelId}
  `;
}

// Atomic claim with row locking AND expiration check
export async function claimActiveCharacter(channelId, userId, timeoutMs = 0) {
  return sql.begin(async (tx) => {
    const lockedRows = await tx`
      SELECT *
      FROM channel_spawn
      WHERE channel_id = ${channelId}
        AND anilist_id IS NOT NULL
      FOR UPDATE
    `;

    const current = lockedRows[0];
    if (!current || !current.anilist_id) {
      return null;
    }

    // Clear active spawn slots
    await tx`
      UPDATE channel_spawn
      SET anilist_id = NULL,
          name = NULL,
          series = NULL,
          image_url = NULL,
          rarity = NULL
      WHERE channel_id = ${channelId}
    `;

    // Check if expired before someone could claim
    if (
      timeoutMs > 0 &&
      current.spawned_at &&
      Date.now() - new Date(current.spawned_at).getTime() >= timeoutMs
    ) {
      return { expired: true, name: current.name };
    }

    const spawn = mapSpawn(current);

    await tx`
      INSERT INTO character_claims (
        user_id, anilist_id, name, series, image_url, rarity, claimed_at
      )
      VALUES (
        ${userId},
        ${String(spawn.anilist_id)},
        ${spawn.name},
        ${spawn.series},
        ${spawn.image_url},
        ${spawn.rarity},
        ${new Date()}
      )
    `;

    return spawn;
  });
}

export async function getUserCollection(userId, limit = 100, rarity = null) {
  const rows = rarity
    ? await sql`
        SELECT id, name, series, rarity, image_url, source, claimed_at
        FROM character_claims
        WHERE user_id = ${userId}
          AND LOWER(rarity) = LOWER(${rarity})
        ORDER BY id DESC
        LIMIT ${limit}
      `
    : await sql`
        SELECT id, name, series, rarity, image_url, source, claimed_at
        FROM character_claims
        WHERE user_id = ${userId}
        ORDER BY id DESC
        LIMIT ${limit}
      `;

  return rows.map((row) => ({
    ...row,
    id: toNumber(row.id),
    claimed_at: iso(row.claimed_at),
  }));
}

export async function getUserCollectionCount(userId) {
  const rows = await sql`
    SELECT COUNT(*)::int AS total
    FROM character_claims
    WHERE user_id = ${userId}
  `;

  return rows[0]?.total || 0;
}

export async function findUserCard(userId, query) {
  const clean = String(query || "").trim();
  if (!clean) return null;

  const idMatch = clean.match(/^#?(\d+)$/);
  if (idMatch) {
    const cardId = Number(idMatch[1]);
    const rows = await sql`
      SELECT id, user_id, name, series, rarity, image_url, source, claimed_at
      FROM character_claims
      WHERE user_id = ${userId} AND id = ${cardId}
      LIMIT 1
    `;
    return rows[0] ? { ...rows[0], id: toNumber(rows[0].id) } : null;
  }

  const rows = await sql`
    SELECT id, user_id, name, series, rarity, image_url, source, claimed_at
    FROM character_claims
    WHERE user_id = ${userId}
      AND name ILIKE ${`%${clean}%`}
    ORDER BY id DESC
    LIMIT 1
  `;

  return rows[0] ? { ...rows[0], id: toNumber(rows[0].id) } : null;
}

export async function setFavoriteCard(userId, claimId) {
  await getOrCreateCompanion(userId);

  if (claimId === null) {
    await sql`
      UPDATE companion_memory
      SET favorite_card_id = NULL, updated_at = ${new Date()}
      WHERE user_id = ${userId}
    `;
    return { cleared: true };
  }

  const rows = await sql`
    SELECT id, name, series, rarity, image_url
    FROM character_claims
    WHERE id = ${claimId} AND user_id = ${userId}
    LIMIT 1
  `;

  if (!rows[0]) return null;

  await sql`
    UPDATE companion_memory
    SET favorite_card_id = ${claimId}, updated_at = ${new Date()}
    WHERE user_id = ${userId}
  `;

  return {
    ...rows[0],
    id: toNumber(rows[0].id),
  };
}

export async function getFavoriteCard(userId) {
  const rows = await sql`
    SELECT cc.id, cc.name, cc.series, cc.rarity, cc.image_url
    FROM companion_memory cm
    JOIN character_claims cc
      ON cm.favorite_card_id = cc.id
     AND cc.user_id = cm.user_id
    WHERE cm.user_id = ${userId}
    LIMIT 1
  `;

  if (!rows[0]) return null;
  return {
    ...rows[0],
    id: toNumber(rows[0].id),
  };
}

export async function tradeCardsAtomic(userAId, cardAId, userBId, cardBId) {
  return sql.begin(async (tx) => {
    const rows = await tx`
      SELECT id, user_id, name, series, rarity, image_url
      FROM character_claims
      WHERE id IN (${cardAId}, ${cardBId})
      FOR UPDATE
    `;

    const cardA = rows.find((r) => toNumber(r.id) === Number(cardAId));
    const cardB = rows.find((r) => toNumber(r.id) === Number(cardBId));

    if (!cardA || !cardB || cardA.user_id !== userAId || cardB.user_id !== userBId) {
      throw new Error("INVALID_OWNERSHIP");
    }

    await tx`
      UPDATE character_claims SET user_id = ${userBId} WHERE id = ${cardAId}
    `;
    await tx`
      UPDATE character_claims SET user_id = ${userAId} WHERE id = ${cardBId}
    `;

    // Unset favorite if a traded card was set as favorite
    await tx`
      UPDATE companion_memory
      SET favorite_card_id = NULL
      WHERE user_id = ${userAId} AND favorite_card_id = ${cardAId}
    `;
    await tx`
      UPDATE companion_memory
      SET favorite_card_id = NULL
      WHERE user_id = ${userBId} AND favorite_card_id = ${cardBId}
    `;

    return {
      cardA: { ...cardA, id: toNumber(cardA.id) },
      cardB: { ...cardB, id: toNumber(cardB.id) },
    };
  });
}

export async function getTopCardCollectors(limit = 10) {
  const rows = await sql`
    SELECT
      user_id,
      COUNT(*)::int AS total_cards,
      COUNT(*) FILTER (WHERE rarity = 'Legendary')::int AS legendary_count,
      COUNT(*) FILTER (WHERE rarity = 'Epic')::int AS epic_count,
      COUNT(*) FILTER (WHERE rarity = 'Rare')::int AS rare_count
    FROM character_claims
    GROUP BY user_id
    ORDER BY total_cards DESC, legendary_count DESC, epic_count DESC
    LIMIT ${limit}
  `;

  return rows;
}

export async function grantCharacterDirectly(userId, character) {
  const resolvedId = resolveCharacterId(character);

  await sql`
    INSERT INTO character_claims (
      user_id, anilist_id, name, series, image_url, rarity, source, claimed_at
    )
    VALUES (
      ${userId},
      ${resolvedId},
      ${character.name},
      ${character.series},
      ${character.image || null},
      ${character.rarity || "Common"},
      ${character.source || "admin"},
      ${new Date()}
    )
  `;
}

export async function listKnownCompanionUserIds(excludeUserId, limit = 100) {
  const rows = await sql`
    SELECT user_id
    FROM companion_memory
    WHERE user_id != ${excludeUserId}
    LIMIT ${limit}
  `;

  return rows.map((r) => r.user_id);
}

// ==================== PASSIVE LEARNING (chat buffer) ====================

export async function addPassiveMessage(userId, content) {
  await sql`
    INSERT INTO passive_chat_buffer (user_id, content, created_at)
    VALUES (${userId}, ${content}, ${new Date()})
  `;
}

export async function getPassiveBuffer(userId) {
  const rows = await sql`
    SELECT id, content
    FROM passive_chat_buffer
    WHERE user_id = ${userId}
    ORDER BY id ASC
  `;

  return rows.map((row) => ({
    ...row,
    id: toNumber(row.id),
  }));
}

export async function getPassiveBufferCount(userId) {
  const rows = await sql`
    SELECT COUNT(*)::int AS total
    FROM passive_chat_buffer
    WHERE user_id = ${userId}
  `;

  return rows[0]?.total || 0;
}

export async function clearPassiveBuffer(userId, uptoId = null) {
  if (uptoId) {
    await sql`
      DELETE FROM passive_chat_buffer
      WHERE user_id = ${userId} AND id <= ${uptoId}
    `;
  } else {
    await sql`
      DELETE FROM passive_chat_buffer
      WHERE user_id = ${userId}
    `;
  }
}

// ==================== VACUUM / STORAGE COMPATIBILITY ====================

export async function vacuumDatabase({ force = false } = {}) {
  try {
    await sql`VACUUM (ANALYZE)`;
    return {
      ok: true,
      engine: "postgres",
      forced: force,
    };
  } catch (error) {
    return {
      ok: false,
      skipped: true,
      engine: "postgres",
      reason: error.message,
    };
  }
}

export async function convertToIncrementalVacuum() {
  return {
    converted: false,
    alreadyIncremental: true,
    engine: "postgres",
    note: "Neon/PostgreSQL uses autovacuum, not SQLite incremental vacuum.",
  };
}

export async function incrementalVacuum(pageCount = 200) {
  return {
    skipped: true,
    engine: "postgres",
    requestedPages: pageCount,
  };
}

export async function getVacuumStatus() {
  const stats = await sql`
    SELECT
      COALESCE(SUM(n_dead_tup), 0)::bigint AS dead_tuples,
      COALESCE(SUM(n_live_tup), 0)::bigint AS live_tuples
    FROM pg_stat_user_tables
  `;

  const size = await sql`
    SELECT pg_database_size(current_database())::bigint AS bytes
  `;

  return {
    engine: "postgres",
    autoVacuumMode: "automatic",
    persistedAutoVacuumMode: "automatic",
    freePages: 0,
    totalPages: 0,
    pageSizeBytes: 8192,
    deadTuples: toNumber(stats[0]?.dead_tuples),
    liveTuples: toNumber(stats[0]?.live_tuples),
    databaseSizeBytes: toNumber(size[0]?.bytes),
  };
}

// ==================== MODEL USAGE ====================

export async function logModelUsage(model, success) {
  await sql`
    INSERT INTO model_usage_stats (model, success_count, fail_count)
    VALUES (${model}, ${success ? 1 : 0}, ${success ? 0 : 1})
    ON CONFLICT (model) DO UPDATE SET
      success_count = model_usage_stats.success_count + EXCLUDED.success_count,
      fail_count = model_usage_stats.fail_count + EXCLUDED.fail_count
  `;
}

export async function getModelStats() {
  const rows = await sql`
    SELECT
      model,
      success_count AS sukses,
      (success_count + fail_count) AS total,
      ROUND(
        (success_count * 100.0) / NULLIF(success_count + fail_count, 0),
        2
      ) AS rate
    FROM model_usage_stats
    ORDER BY total DESC
  `;

  return rows.map((row) => ({
    ...row,
    sukses: toNumber(row.sukses),
    total: toNumber(row.total),
    rate: row.rate === null ? null : toNumber(row.rate),
  }));
}

export async function getDatabaseSizeBytes() {
  const rows = await sql`
    SELECT pg_database_size(current_database())::bigint AS bytes
  `;

  return Number(rows[0]?.bytes ?? 0);
}

// ==================== CHANNEL MESSAGE LOG ====================

export async function logChannelMessage({
  guildId,
  channelId,
  messageId,
  authorId,
  authorName,
  isBot = false,
  content,
  replyToMessageId = null,
  createdAt = new Date(),
}) {
  const body = String(content || "").slice(0, 2000);
  if (!body.trim()) return;

  await sql`
    INSERT INTO channel_message_log (
      guild_id, channel_id, message_id, author_id, author_name,
      is_bot, content, reply_to_message_id, created_at
    )
    VALUES (
      ${guildId}, ${channelId}, ${messageId}, ${authorId}, ${authorName},
      ${isBot}, ${body}, ${replyToMessageId}, ${createdAt}
    )
    ON CONFLICT (message_id) DO NOTHING
  `;
}

export async function getChannelLog(channelId, limit = 120) {
  const rows = await sql`
    SELECT message_id, author_id, author_name, is_bot, content, created_at
    FROM channel_message_log
    WHERE channel_id = ${channelId}
    ORDER BY id DESC
    LIMIT ${limit}
  `;

  return rows.reverse();
}

export async function trimChannelLog(channelId, retain = 800) {
  await sql`
    DELETE FROM channel_message_log
    WHERE channel_id = ${channelId}
      AND id NOT IN (
        SELECT id FROM channel_message_log
        WHERE channel_id = ${channelId}
        ORDER BY id DESC
        LIMIT ${retain}
      )
  `;
}

// ==================== SPEECH STYLE STORAGE ====================

export async function saveSpeechStyle(userId, profile) {
  await sql`
    UPDATE companion_memory
    SET speech_style = ${JSON.stringify(profile || {})},
        style_sample_count = ${Number(profile?.sampleCount) || 0}
    WHERE user_id = ${userId}
  `;
}

export async function getSpeechStyle(userId) {
  const rows = await sql`
    SELECT speech_style FROM companion_memory WHERE user_id = ${userId}
  `;
  const raw = rows[0]?.speech_style;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function saveGuildStyle(guildId, profile) {
  await sql`
    INSERT INTO bot_settings (key, value)
    VALUES (${`style:guild:${guildId}`}, ${JSON.stringify(profile || {})})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
}

export async function getGuildStyle(guildId) {
  const rows = await sql`
    SELECT value FROM bot_settings WHERE key = ${`style:guild:${guildId}`}
  `;
  const raw = rows[0]?.value;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function getAuthorChannelSamples(channelId, authorId, limit = 80) {
  const rows = await sql`
    SELECT content FROM channel_message_log
    WHERE channel_id = ${channelId}
      AND author_id = ${authorId}
      AND is_bot = FALSE
    ORDER BY id DESC
    LIMIT ${limit}
  `;
  return rows.reverse().map((r) => r.content);
}

// ==================== TOKEN USAGE TRACKING ====================

export async function logTokenUsage({
  userId,
  channelId,
  guildId,
  model,
  promptTokens,
  completionTokens,
  costUsd = null,
}) {
  const totalTokens = promptTokens + completionTokens;

  await sql`
    INSERT INTO token_usage (
      user_id, channel_id, guild_id, model,
      prompt_tokens, completion_tokens, total_tokens, cost_usd
    )
    VALUES (
      ${userId}, ${channelId}, ${guildId}, ${model},
      ${promptTokens}, ${completionTokens}, ${totalTokens}, ${costUsd}
    )
  `;
}

export async function getTokenUsageStats(userId, days = 7) {
  let rows;

  if (userId) {
    rows = await sql`
      SELECT
        DATE(created_at) AS date,
        COUNT(*) AS request_count,
        COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total_cost_usd
      FROM token_usage
      WHERE created_at >= NOW() - ${days} * INTERVAL '1 day'
        AND user_id = ${userId}
      GROUP BY DATE(created_at)
      ORDER BY date DESC
    `;
  } else {
    rows = await sql`
      SELECT
        DATE(created_at) AS date,
        COUNT(*) AS request_count,
        COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total_cost_usd
      FROM token_usage
      WHERE created_at >= NOW() - ${days} * INTERVAL '1 day'
      GROUP BY DATE(created_at)
      ORDER BY date DESC
    `;
  }

  return rows;
}

export async function getTokenUsageByModel(userId, days = 7) {
  let rows;

  if (userId) {
    rows = await sql`
      SELECT
        model,
        COUNT(*) AS request_count,
        COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total_cost_usd
      FROM token_usage
      WHERE created_at >= NOW() - ${days} * INTERVAL '1 day'
        AND user_id = ${userId}
      GROUP BY model
      ORDER BY total_tokens DESC
    `;
  } else {
    rows = await sql`
      SELECT
        model,
        COUNT(*) AS request_count,
        COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total_cost_usd
      FROM token_usage
      WHERE created_at >= NOW() - ${days} * INTERVAL '1 day'
      GROUP BY model
      ORDER BY total_tokens DESC
    `;
  }

  return rows;
}

export async function getTopTokenUsers(days = 7, limit = 10) {
  const rows = await sql`
    SELECT
      user_id,
      COUNT(*) AS request_count,
      COALESCE(SUM(total_tokens), 0) AS total_tokens,
      COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS total_cost_usd
    FROM token_usage
    WHERE created_at >= NOW() - ${days} * INTERVAL '1 day'
      AND user_id IS NOT NULL
    GROUP BY user_id
    ORDER BY total_tokens DESC
    LIMIT ${limit}
  `;

  return rows;
}

export async function getTodayTokenUsage(userId) {
  let rows;

  if (userId) {
    rows = await sql`
      SELECT
        COUNT(*) AS request_count,
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS cost_usd
      FROM token_usage
      WHERE DATE(created_at) = CURRENT_DATE
        AND user_id = ${userId}
    `;
  } else {
    rows = await sql`
      SELECT
        COUNT(*) AS request_count,
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS cost_usd
      FROM token_usage
      WHERE DATE(created_at) = CURRENT_DATE
    `;
  }

  return rows[0] || {
    request_count: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
  };
}

export async function pruneTokenUsage(retainDays = 30) {
  const result = await sql`
    DELETE FROM token_usage
    WHERE created_at < NOW() - ${retainDays} * INTERVAL '1 day'
  `;

  return result.count;
}

export async function closeDB() {
  await sql.end();
}