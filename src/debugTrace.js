// ==================== AI DEBUG TRACE ====================
// Writes one JSONL record per AI call, plus the full system prompt of the
// most recent call. Only active when DEBUG_MODE=true.
//
// Traces contain real user messages. Keep logs/ out of version control.

import { mkdir, appendFile, writeFile } from "node:fs/promises";
import { DEBUG_MODE } from "./config.js";

const LOG_DIR = "logs";
const TRACE_FILE = `${LOG_DIR}/ai-trace.jsonl`;
const PROMPT_FILE = `${LOG_DIR}/last-system-prompt.txt`;

export async function traceAiCall(data) {
  if (!DEBUG_MODE) return;

  try {
    await mkdir(LOG_DIR, { recursive: true });

    const { systemPrompt, ...record } = data;

    await appendFile(
      TRACE_FILE,
      JSON.stringify({ at: new Date().toISOString(), ...record }) + "\n",
      "utf8"
    );

    if (systemPrompt) {
      await writeFile(PROMPT_FILE, systemPrompt, "utf8");
    }
  } catch (error) {
    console.error("AI trace failed:", error.message);
  }
}