import "dotenv/config";
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, {
  max: 1,
  ssl: "require",
  prepare: false,
});

async function run() {
  console.log("Adding speech style columns...");

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS speech_style TEXT NOT NULL DEFAULT ''
  `;

  await sql`
    ALTER TABLE companion_memory
    ADD COLUMN IF NOT EXISTS style_sample_count INTEGER NOT NULL DEFAULT 0
  `;

  const rows = await sql`
    SELECT user_id, style_sample_count FROM companion_memory ORDER BY user_id
  `;

  console.table(rows);
  await sql.end();
  console.log("Done. Style profiles populate automatically as members chat.");
}

run().catch(async (err) => {
  console.error("Failed:", err.message);
  await sql.end();
  process.exit(1);
});