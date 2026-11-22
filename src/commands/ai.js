import { BOT_NAME, MAX_OUTPUT_CHARS, calculateTokenCost } from "../config.js";
import { saveHistory, logChannelMessage, logTokenUsage } from "../database.js";
import { callGemini } from "../gemini.js";
import {
  buildCompanionMessages,
  updateCompanionAfterReply,
  findNameMentionedUsers,
} from "../companion.js";
import {
  buildServerRosterContext,
  buildChannelContext,
} from "../serverContext.js";
import { formatForDiscord, splitForDiscord } from "../discordFormat.js";
import { traceAiCall } from "../debugTrace.js";

// Discord rejects messages over 2000 characters.
const DISCORD_HARD_LIMIT = 2000;

function inspectContext(sysPrompt) {
  return {
    systemPromptChars: sysPrompt.length,
    hasLanguageBlock: sysPrompt.includes("[LANGUAGE"),
    hasStyleBlock: sysPrompt.includes("ACTUALLY TYPES"),
    hasServerVibe: sysPrompt.includes("[SERVER VIBE]"),
    hasRoster: sysPrompt.includes("[SERVER ROSTER - AUTHORITATIVE]"),
    rosterUnavailable: sysPrompt.includes("[SERVER ROSTER - UNAVAILABLE]"),
    hasTranscript: sysPrompt.includes("[CHANNEL TRANSCRIPT"),
    hasOpeningBlock: sysPrompt.includes("[OPENINGS YOU ALREADY USED"),
  };
}

function parseStyleSnapshot(raw) {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return {
      confident: !!p.confident,
      sampleCount: p.sampleCount ?? 0,
      language: p.language ?? null,
      formality: p.formality ?? null,
      avgLength: p.avgLength ?? null,
      casing: p.casing ?? null,
      punctuation: p.punctuation ?? null,
      emojiPerMessage: p.emojiPerMessage ?? null,
      laughter: p.laughter ?? [],
      particles: p.particles ?? [],
      pronouns: p.pronouns ?? [],
    };
  } catch {
    return null;
  }
}

export async function handleAiCommand(client, msg, prompt) {
  const explicitMentions = [...msg.mentions.users.values()].filter(
    (u) => u.id !== msg.author.id && u.id !== client.user.id
  );

  const nameMentioned = await findNameMentionedUsers(
    msg,
    prompt,
    new Set([msg.author.id, client.user.id, ...explicitMentions.map((u) => u.id)])
  );

  const mentionedUsers = [...explicitMentions, ...nameMentioned];

  // Roster + transcript are independent; fetch them concurrently.
  const [rosterContext, channelContext] = await Promise.all([
    buildServerRosterContext(msg),
    buildChannelContext(msg),
  ]);

  const { messages, state, register, languageRule } =
    await buildCompanionMessages(
      msg.author.id,
      prompt,
      mentionedUsers,
      channelContext,
      rosterContext,
      msg
    );

  const sysPrompt = messages[0]?.content || "";

  const traceBase = {
    userId: msg.author.id,
    channelId: msg.channel.id,
    guildId: msg.guild?.id || null,
    prompt,
    register: register?.key || null,
    language: languageRule || null,
    relationshipLevel: state?.relationship_xp ?? null,
    interactionCount: state?.interaction_count ?? null,
    styleProfile: parseStyleSnapshot(state?.speech_style),
    mentionedUserIds: mentionedUsers.map((u) => u.id),
    ...inspectContext(sysPrompt),
    systemPrompt: sysPrompt,
  };

  const thinkingMessage = await msg.reply(`${BOT_NAME} is thinking...`);

  const aiResponse = await callGemini(messages);

  if (!aiResponse) {
    await traceAiCall({ ...traceBase, outcome: "provider_failed" });
    return thinkingMessage.edit(
      `${BOT_NAME} failed to get a response from the AI provider.`
    );
  }

  const { result, model } = aiResponse;

  if (!result || !result.trim()) {
    await traceAiCall({ ...traceBase, outcome: "empty_result", model });
    return thinkingMessage.edit(
      `${BOT_NAME} gathered information but could not compose a final answer.`
    );
  }

  // Deterministic formatting: tables become lists, headings become bold.
  const cleaned = formatForDiscord(result);
  
  // Simple newline header (no model badge).
  const header = `\n`;

  const budget = Math.min(MAX_OUTPUT_CHARS, DISCORD_HARD_LIMIT) - header.length;
  const chunks = splitForDiscord(cleaned, budget);

  await traceAiCall({
    ...traceBase,
    outcome: "ok",
    model,
    rawChars: result.length,
    cleanedChars: cleaned.length,
    rawHadTable: /\|.*\|/.test(result),
    cleanedHadTable: /\|.*\|/.test(cleaned),
    rawHadHeading: /^\s{0,3}#{1,6}\s/m.test(result),
    chunkCount: chunks.length,
    rawResult: result,
    cleanedResult: cleaned,
  });

  if (!chunks.length) {
    return thinkingMessage.edit(
      `${BOT_NAME} produced an empty answer after formatting.`
    );
  }

  const sent = await thinkingMessage.edit(header + chunks[0]);

  const sentMessages = [sent];
  for (let i = 1; i < chunks.length; i++) {
    sentMessages.push(await msg.channel.send(chunks[i]));
  }

  // Persist the bot's own replies so the channel transcript stays complete.
  // Store the chunk text, not m.content, so the model header does not
  // accumulate in the transcript and eat the context budget.
  for (let i = 0; i < sentMessages.length; i++) {
    logChannelMessage({
      guildId: msg.guild?.id || null,
      channelId: msg.channel.id,
      messageId: sentMessages[i].id,
      authorId: client.user.id,
      authorName: BOT_NAME,
      isBot: true,
      content: chunks[i],
      replyToMessageId: msg.id,
      createdAt: sentMessages[i].createdAt,
    }).catch(() => {});
  }

  // Log token usage with user context.
  if (aiResponse.usage) {
    const costUsd = calculateTokenCost(
      model,
      aiResponse.usage.prompt_tokens || 0,
      aiResponse.usage.completion_tokens || 0
    );

    logTokenUsage({
      userId: msg.author.id,
      channelId: msg.channel.id,
      guildId: msg.guild?.id || null,
      model,
      promptTokens: aiResponse.usage.prompt_tokens || 0,
      completionTokens: aiResponse.usage.completion_tokens || 0,
      costUsd,
    }).catch(() => {});
  }

  try {
    await saveHistory(msg.author.id, prompt, cleaned, model);
    await updateCompanionAfterReply(msg.author.id, state, prompt, cleaned);
  } catch (error) {
    console.error(
      "Failed to save history/companion data (reply was sent):",
      error.message
    );
  }
}