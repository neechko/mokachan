import { BOT_NAME, MAX_OUTPUT_CHARS, calculateTokenCost } from "../config.js";
import { saveHistory, logChannelMessage, logTokenUsage } from "../database.js";
import { callAi } from "../aiClient.js";
import {
  buildCompanionMessages,
  updateCompanionAfterReply,
  findNameMentionedUsers,
  sanitizeRepetitiveEnding,
} from "../companion.js";
import {
  buildServerRosterContext,
  buildChannelContext,
} from "../serverContext.js";
import { extractMessageAttachments } from "../attachmentReader.js";
import { formatForDiscord, splitForDiscord } from "../discordFormat.js";
import { traceAiCall } from "../debugTrace.js";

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
    hasRepliedContext: sysPrompt.includes("[REPLIED-TO MESSAGE]"),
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

export async function handleAiCommand(client, msg, prompt = "") {
  const rawPrompt = String(prompt || "").trim();

  const [rosterContext, channelContext, attachments] = await Promise.all([
    buildServerRosterContext(msg),
    buildChannelContext(msg),
    extractMessageAttachments(msg),
  ]);

  const hasImages = attachments.imageUrls.length > 0;
  const hasAttachments = hasImages || attachments.textBlocks.length > 0;

  if (!rawPrompt && !hasAttachments) {
    return msg.reply("Tulis pertanyaan atau lampirkan gambar/file dulu ya.");
  }

  const effectivePrompt =
    rawPrompt ||
    (hasImages
      ? "Tolong lihat dan jelaskan gambar yang aku lampirkan ini."
      : "Tolong baca dan jelaskan isi file yang aku lampirkan ini.");

  const fullPromptForAi =
    attachments.textBlocks.length > 0
      ? `${effectivePrompt}\n\n${attachments.textBlocks.join("\n\n")}`
      : effectivePrompt;

  const historyPrompt =
    attachments.textBlocks.length > 0
      ? `${effectivePrompt} [melampirkan ${attachments.textBlocks.length} file]`
      : hasImages
      ? `${effectivePrompt} [melampirkan ${attachments.imageUrls.length} gambar]`
      : effectivePrompt;

  const explicitMap = new Map();

  for (const u of msg.mentions.users.values()) {
    if (u.id !== msg.author.id && u.id !== client.user.id) {
      explicitMap.set(u.id, u);
    }
  }

  const repliedUser = msg.mentions?.repliedUser;
  if (
    repliedUser &&
    !repliedUser.bot &&
    repliedUser.id !== msg.author.id &&
    repliedUser.id !== client.user.id
  ) {
    explicitMap.set(repliedUser.id, repliedUser);
  }

  const explicitMentions = [...explicitMap.values()];

  const nameMentioned = await findNameMentionedUsers(
    msg,
    effectivePrompt,
    new Set([msg.author.id, client.user.id, ...explicitMentions.map((u) => u.id)])
  );

  const mentionedUsers = [...explicitMentions, ...nameMentioned];

  const { messages, state, register, languageRule } =
    await buildCompanionMessages(
      msg.author.id,
      fullPromptForAi,
      mentionedUsers,
      channelContext,
      rosterContext,
      msg,
      "",
      hasImages
    );

  const sysPrompt = messages[0]?.content || "";

  const traceBase = {
    userId: msg.author.id,
    channelId: msg.channel.id,
    guildId: msg.guild?.id || null,
    prompt: effectivePrompt,
    imageCount: attachments.imageUrls.length,
    textFileCount: attachments.textBlocks.length,
    register: register?.key || null,
    temperature: register?.temperature ?? null,
    language: languageRule || null,
    relationshipLevel: state?.relationship_xp ?? null,
    interactionCount: state?.interaction_count ?? null,
    styleProfile: parseStyleSnapshot(state?.speech_style),
    mentionedUserIds: mentionedUsers.map((u) => u.id),
    ...inspectContext(sysPrompt),
    systemPrompt: sysPrompt,
  };

  const thinkingMessage = await msg.reply(`${BOT_NAME} is thinking...`);

  const aiResponse = await callAi(messages, {
    temperature: register?.temperature,
    images: attachments.imageUrls,
    toolContext: {
      userId: msg.author.id,
      channelId: msg.channel.id,
      guildId: msg.guild?.id || null,
    },
  });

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

  const cleaned = sanitizeRepetitiveEnding(
    msg.author.id,
    formatForDiscord(result)
  );

  const budget = Math.min(MAX_OUTPUT_CHARS, DISCORD_HARD_LIMIT);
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

  const sent = await thinkingMessage.edit(chunks[0]).catch(() =>
    msg.channel.send(chunks[0])
  );

  const sentMessages = [sent];
  for (let i = 1; i < chunks.length; i++) {
    sentMessages.push(await msg.channel.send(chunks[i]));
  }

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
    await saveHistory(msg.author.id, historyPrompt, cleaned, model);
    await updateCompanionAfterReply(msg.author.id, state, historyPrompt, cleaned);
  } catch (error) {
    console.error(
      "Failed to save history/companion data (reply was sent):",
      error.message
    );
  }
}