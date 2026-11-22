import "dotenv/config";
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, {
  max: 1,
  ssl: "require",
  prepare: false,
});

async function run() {
  console.log("Creating token_usage table...");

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

  console.log("Done. Token tracking is now active.");
  await sql.end();
}

run().catch(async (err) => {
  console.error("Failed:", err.message);
  await sql.end();
  process.exit(1);
});