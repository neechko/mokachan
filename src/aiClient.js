import * as config from "./config.js";
import { logModelUsage, createReminder } from "./database.js";
import { searchWeb } from "./webSearch.js";
import { readUrlContent } from "./urlReader.js";

const {
  AI_ENDPOINT,
  AI_API_KEY,
  AI_MODELS = [
    "nvidia/nemotron-3-ultra-550b-a55b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
  ],
  AI_MAX_RETRIES = 2,
  AI_RETRY_DELAY = 1000,
  AI_MAX_TOTAL_ATTEMPTS = 6,
  AI_MODEL_COOLDOWN_MS = 60000,
  DEBUG_MODE = false,
} = config;

const DEFAULT_VISION_MODELS = (
  process.env.AI_VISION_MODELS ||
  "nvidia/nemotron-3.5-super-vl-120b-a12b,nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
)
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

const AI_VISION_MODELS =
  Array.isArray(config.AI_VISION_MODELS) && config.AI_VISION_MODELS.length > 0
    ? config.AI_VISION_MODELS
    : DEFAULT_VISION_MODELS;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rateLimitedUntil = new Map();
const REQUEST_TIMEOUT_MS = 60000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function debugLog(...args) {
  if (DEBUG_MODE) console.log(...args);
}

function isOnCooldown(model) {
  const until = rateLimitedUntil.get(model);
  return typeof until === "number" && Date.now() < until;
}

function putOnCooldown(model, ms) {
  rateLimitedUntil.set(model, Date.now() + (ms ?? AI_MODEL_COOLDOWN_MS));
}

function getRetryAfterMs(response) {
  const ra = response.headers?.get?.("retry-after");
  if (ra) {
    const s = parseInt(ra, 10);
    if (Number.isFinite(s)) return s * 1000;
  }
  const reset = response.headers?.get?.("x-ratelimit-reset");
  if (reset) {
    const e = parseInt(reset, 10);
    if (Number.isFinite(e)) {
      const ms = e > 1e12 ? e : e * 1000;
      const d = ms - Date.now();
      return d > 0 ? d : null;
    }
  }
  return null;
}

function inferImageMime(url, contentTypeHeader) {
  const cleanHeader = String(contentTypeHeader || "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (cleanHeader === "image/png" || cleanHeader === "image/webp" || cleanHeader === "image/jpeg") {
    return cleanHeader;
  }
  if (cleanHeader === "image/jpg") return "image/jpeg";

  const pathname = String(url || "").split("?")[0].toLowerCase();
  if (pathname.endsWith(".png")) return "image/png";
  if (pathname.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

async function resolveImagesToDataUrls(urls) {
  const results = [];

  for (const rawUrl of urls.slice(0, 3)) {
    const url = String(rawUrl || "").trim();
    if (!url) continue;

    if (url.startsWith("data:image/")) {
      results.push(url);
      continue;
    }

    if (!/^https?:\/\//i.test(url)) continue;

    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        console.warn(`Vision image download HTTP ${res.status}: ${url}`);
        continue;
      }

      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_IMAGE_BYTES) {
        continue;
      }

      const mime = inferImageMime(url, res.headers.get("content-type"));
      const base64 = Buffer.from(arrayBuf).toString("base64");
      results.push(`data:${mime};base64,${base64}`);
    } catch (err) {
      console.warn(`Gagal mengunduh gambar untuk Vision: ${err.message}`);
    }
  }

  return results;
}

function foldSystemIntoUserMessages(messages) {
  const sys = messages.find((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");
  if (!sys || !rest.length) return rest;

  const cloned = rest.map((m) => ({ ...m }));
  const lastIdx = cloned.length - 1;
  const sysText = `[Instruksi Karakter]\n${String(sys.content || "").slice(0, 2500)}\n\n`;

  if (Array.isArray(cloned[lastIdx].content)) {
    cloned[lastIdx].content = cloned[lastIdx].content.map((part, idx) =>
      idx === 0 && part.type === "text"
        ? { ...part, text: `${sysText}${part.text}` }
        : part
    );
  } else {
    cloned[lastIdx].content = `${sysText}${cloned[lastIdx].content}`;
  }

  return cloned;
}

function stripImagesFromMessages(messages) {
  return messages.map((m) => {
    if (!Array.isArray(m.content)) return m;
    const textPart = m.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    return {
      ...m,
      content: `${textPart}\n[Catatan sistem: user melampirkan gambar, tetapi model ini hanya mendukung teks.]`.trim(),
    };
  });
}

function buildToolsSchema(toolContext) {
  const tools = [
    {
      type: "function",
      function: {
        name: "search_web",
        description:
          "Search the web for current events, real-time information, weather, schedules, or unknown facts.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The exact search query.",
            },
          },
          required: ["query"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "read_url",
        description:
          "Fetch and read the text content of a specific webpage, article, documentation, or GitHub file URL shared by the user.",
        parameters: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The full http or https URL to read.",
            },
          },
          required: ["url"],
        },
      },
    },
  ];

  if (toolContext?.userId && toolContext?.channelId) {
    tools.push({
      type: "function",
      function: {
        name: "set_reminder",
        description:
          "Schedule a reminder to ping the user in this Discord channel after a specified number of minutes.",
        parameters: {
          type: "object",
          properties: {
            message: {
              type: "string",
              description: "What to remind the user about.",
            },
            delay_minutes: {
              type: "number",
              description:
                "Minutes from now until the reminder triggers (minimum 1, maximum 43200).",
            },
          },
          required: ["message", "delay_minutes"],
        },
      },
    });
  }

  return tools;
}

async function callModel(
  model,
  messages,
  budget,
  tools = null,
  callConfig = {},
  hasImages = false,
  foldedSystemTried = false
) {
  let delay = AI_RETRY_DELAY;
  const temperature =
    typeof callConfig.temperature === "number" ? callConfig.temperature : 0.75;
  const requestedMax =
    typeof callConfig.maxTokens === "number" ? callConfig.maxTokens : 4096;
  const maxTokens = Math.min(Math.max(requestedMax, 2048), 4096);

  for (let attempt = 1; attempt <= AI_MAX_RETRIES; attempt++) {
    if (budget.used >= budget.max) return { failed: true, budgetExceeded: true };
    budget.used++;

    try {
      const body = {
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: false,
      };

      if (tools && tools.length > 0) {
        body.tools = tools;
        body.tool_choice = "auto";
      }

      const response = await fetch(AI_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${AI_API_KEY}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errText = await response.text();
        let errJson = errText;
        try {
          errJson = JSON.parse(errText);
        } catch {}

        console.error(`AI [${model}] HTTP ${response.status}:`, errJson);

        if (response.status === 429) {
          putOnCooldown(model, getRetryAfterMs(response));
          await logModelUsage(model, false);
          return { failed: true, rateLimited: true };
        }

        if (response.status === 404 || response.status === 410) {
          console.warn(`AI [${model}] tidak tersedia. Langsung skip.`);
          await logModelUsage(model, false);
          return { failed: true, rateLimited: false };
        }

        if (response.status === 400 && tools && tools.length > 0) {
          console.warn(`AI [${model}] tidak support Tool Calling. Fallback mode biasa.`);
          return callModel(
            model,
            messages,
            budget,
            null,
            callConfig,
            hasImages,
            foldedSystemTried
          );
        }

        if (response.status === 400 && hasImages) {
          if (!foldedSystemTried && messages.some((m) => m.role === "system")) {
            console.warn(`AI [${model}] coba gabungkan system prompt ke user message untuk Vision.`);
            return callModel(
              model,
              foldSystemIntoUserMessages(messages),
              budget,
              tools,
              callConfig,
              true,
              true
            );
          }

          if (AI_VISION_MODELS.includes(model)) {
            console.warn(`AI [${model}] menolak payload Vision. Lanjut ke model Vision berikutnya.`);
            await logModelUsage(model, false);
            return { failed: true, rateLimited: false };
          }

          console.warn(`AI [${model}] tidak support Vision. Fallback ke mode teks.`);
          return callModel(
            model,
            stripImagesFromMessages(messages),
            budget,
            tools,
            callConfig,
            false,
            foldedSystemTried
          );
        }

        if (attempt < AI_MAX_RETRIES) {
          await sleep(delay);
          delay *= 2;
          continue;
        }

        await logModelUsage(model, false);
        return { failed: true, rateLimited: false };
      }

      const data = await response.json();
      debugLog(`\n[DEBUG ${model}] Response:`, JSON.stringify(data).substring(0, 800));

      const message = data?.choices?.[0]?.message || {};
      const result = message.content?.trim() || "";
      const hasToolCalls =
        Array.isArray(message.tool_calls) && message.tool_calls.length > 0;

      if (!result && !hasToolCalls) {
        console.error(`AI [${model}] empty response without tool calls`);
        await logModelUsage(model, false);
        return { failed: true, rateLimited: false };
      }

      await logModelUsage(model, true);

      const usage = data.usage || null;

      return { failed: false, result, message, usage };
    } catch (err) {
      console.error(`AI [${model}] Network/Timeout error:`, err.message);
      if (attempt < AI_MAX_RETRIES) {
        await sleep(delay);
        delay *= 2;
        continue;
      }
      await logModelUsage(model, false);
      return { failed: true, rateLimited: false };
    }
  }
  return { failed: true, rateLimited: false };
}

export async function callAi(messages, options = {}) {
  const useTools = options.useTools !== false;
  const rawImages = Array.isArray(options.images) ? options.images.filter(Boolean) : [];
  const images = rawImages.length > 0 ? await resolveImagesToDataUrls(rawImages) : [];

  if (rawImages.length > 0) {
    console.log(
      `[Vision] Lampiran terdeteksi: ${rawImages.length} gambar, siap diproses: ${images.length} data URI`
    );
  }

  const candidateModels =
    Array.isArray(options.models) && options.models.length > 0
      ? options.models
      : images.length > 0 && AI_VISION_MODELS.length > 0
      ? [...new Set([...AI_VISION_MODELS, ...AI_MODELS])]
      : AI_MODELS;
  const toolContext = options.toolContext || null;

  const callConfig = {
    temperature: options.temperature ?? 0.75,
    maxTokens: options.maxTokens ?? 4096,
  };

  const sys = messages.find((m) => m.role === "system");
  const chat = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role, content: m.content }));

  if (images.length > 0 && chat.length > 0) {
    const lastIdx = chat.length - 1;
    if (chat[lastIdx].role === "user") {
      const textPrompt =
        String(chat[lastIdx].content || "").trim() ||
        "Tolong analisis gambar yang dilampirkan ini.";
      chat[lastIdx] = {
        role: "user",
        content: [
          { type: "text", text: textPrompt },
          ...images.map((url) => ({
            type: "image_url",
            image_url: { url },
          })),
        ],
      };
    }
  }

  const initialMessages = sys
    ? [{ role: "system", content: sys.content }, ...chat]
    : chat;

  const budget = { used: 0, max: AI_MAX_TOTAL_ATTEMPTS };
  const skipped = [];
  const tools = useTools && images.length === 0 ? buildToolsSchema(toolContext) : null;

  for (const model of candidateModels) {
    if (isOnCooldown(model)) {
      skipped.push(model);
      continue;
    }
    if (budget.used >= budget.max) break;

    let currentMessages = [...initialMessages];
    let toolIterations = 0;
    const MAX_TOOL_ITERATIONS = 2;
    const executedToolKeys = new Set();
    let finalResult = null;
    let finalUsage = null;
    let modelFailed = false;

    while (toolIterations <= MAX_TOOL_ITERATIONS) {
      const out = await callModel(
        model,
        currentMessages,
        budget,
        tools,
        callConfig,
        images.length > 0
      );

      if (out.budgetExceeded) return null;
      if (out.failed) {
        modelFailed = true;
        break;
      }

      const { message, result, usage } = out;

      if (usage) {
        if (!finalUsage) {
          finalUsage = { prompt_tokens: 0, completion_tokens: 0 };
        }
        finalUsage.prompt_tokens += usage.prompt_tokens || 0;
        finalUsage.completion_tokens += usage.completion_tokens || 0;
      }

      if (message.tool_calls && message.tool_calls.length > 0) {
        toolIterations++;
        currentMessages.push(message);

        if (toolIterations > MAX_TOOL_ITERATIONS) {
          debugLog(`AI [${model}] Max tool iterations. Forcing final answer.`);
          for (const toolCall of message.tool_calls) {
            currentMessages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content:
                "Tool limit reached. Answer directly using the information already gathered above.",
            });
          }
          break;
        }

        for (const toolCall of message.tool_calls) {
          const fnName = toolCall.function?.name;
          let args = {};
          try {
            args = JSON.parse(toolCall.function?.arguments || "{}");
          } catch {
            console.error("Failed to parse tool arguments:", toolCall.function?.arguments);
          }

          let toolOutput = "";

          if (fnName === "search_web") {
            const rawQuery = String(args.query || "").trim();
            const key = `search:${rawQuery.toLowerCase()}`;

            if (!rawQuery) {
              toolOutput = "Empty search query.";
            } else if (executedToolKeys.has(key)) {
              toolOutput = `Query "${rawQuery}" was already searched above. Use the previous results.`;
            } else {
              executedToolKeys.add(key);
              toolOutput = await searchWeb(rawQuery);
            }
          } else if (fnName === "read_url") {
            const rawUrl = String(args.url || "").trim();
            const key = `url:${rawUrl.toLowerCase()}`;

            if (!rawUrl) {
              toolOutput = "Empty URL.";
            } else if (executedToolKeys.has(key)) {
              toolOutput = `URL "${rawUrl}" was already read above. Use the previous content.`;
            } else {
              executedToolKeys.add(key);
              toolOutput = await readUrlContent(rawUrl);
            }
          } else if (fnName === "set_reminder") {
            const reminderText = String(args.message || "").trim();
            const mins = Number(args.delay_minutes);

            if (!toolContext?.userId || !toolContext?.channelId) {
              toolOutput = "Reminder cannot be set without user and channel context.";
            } else if (!reminderText) {
              toolOutput = "Reminder message cannot be empty.";
            } else if (!Number.isFinite(mins) || mins < 0.5 || mins > 43200) {
              toolOutput = "delay_minutes must be between 1 and 43200 minutes (30 days).";
            } else {
              const remindAt = new Date(Date.now() + Math.round(mins * 60 * 1000));
              try {
                const created = await createReminder({
                  userId: toolContext.userId,
                  channelId: toolContext.channelId,
                  guildId: toolContext.guildId || null,
                  message: reminderText,
                  remindAt,
                });
                toolOutput = `Reminder #${created.id} scheduled for ${remindAt.toISOString()} (in ${mins} minute(s)): "${reminderText}".`;
              } catch (err) {
                toolOutput = `Failed to save reminder: ${err.message}`;
              }
            }
          } else {
            toolOutput = `Unknown tool: ${fnName}`;
          }

          currentMessages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: toolOutput,
          });
        }
      } else {
        finalResult = result;
        break;
      }
    }

    if (!finalResult && !modelFailed) {
      currentMessages.push({
        role: "user",
        content:
          "Batas pemanggilan tool sudah tercapai. Langsung tulis jawaban akhirmu berdasarkan data yang sudah terkumpul di atas tanpa memanggil tool lagi.",
      });
      const finalOut = await callModel(
        model,
        currentMessages,
        budget,
        null,
        callConfig,
        images.length > 0
      );
      if (!finalOut.failed && finalOut.result) {
        finalResult = finalOut.result;
        if (finalOut.usage) {
          if (!finalUsage) {
            finalUsage = { prompt_tokens: 0, completion_tokens: 0 };
          }
          finalUsage.prompt_tokens += finalOut.usage.prompt_tokens || 0;
          finalUsage.completion_tokens += finalOut.usage.completion_tokens || 0;
        }
      } else {
        modelFailed = true;
      }
    }

    if (!modelFailed && finalResult !== null) {
      return { result: finalResult, model, usage: finalUsage };
    }
  }

  if (skipped.length) console.warn(`Cooldown: ${skipped.join(", ")}`);
  console.error("All models failed.");
  return null;
}