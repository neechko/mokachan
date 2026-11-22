import { BOT_NAME, MAX_OUTPUT_CHARS } from "../config.js";
import { saveHistory, logChannelMessage } from "../database.js";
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

  const { messages, state } = await buildCompanionMessages(
    msg.author.id,
    prompt,
    mentionedUsers,
    channelContext,
    rosterContext
  );

  const thinkingMessage = await msg.reply(`${BOT_NAME} is thinking...`);

  const aiResponse = await callGemini(messages);

  if (!aiResponse) {
    return thinkingMessage.edit(
      `${BOT_NAME} failed to get a response from the AI provider.`
    );
  }

  const { result, model } = aiResponse;

  if (!result || !result.trim()) {
    return thinkingMessage.edit(
      `${BOT_NAME} gathered information but could not compose a final answer.`
    );
  }

  // Deterministic formatting: tables become lists, headings become bold.
  const cleaned = formatForDiscord(result);
  const header = `**${BOT_NAME}**\n> Model: \`${model}\`\n\n`;
  const chunks = splitForDiscord(cleaned, MAX_OUTPUT_CHARS - header.length);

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
  for (const m of sentMessages) {
    logChannelMessage({
      guildId: msg.guild?.id || null,
      channelId: msg.channel.id,
      messageId: m.id,
      authorId: client.user.id,
      authorName: BOT_NAME,
      isBot: true,
      content: m.content,
      replyToMessageId: msg.id,
      createdAt: m.createdAt,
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