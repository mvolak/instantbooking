import { createTelegramAdapter } from "@chat-adapter/telegram";
import { Chat, type Logger, type Message, type StateAdapter, type Thread } from "chat";
import type { DmConversation, DmInbound } from "../dm-conversation";
import type { TelegramChannelConfig } from "./config";

/** Chat SDK de-duplication window for platform redeliveries. */
const DEDUPE_TTL_MS = 24 * 60 * 60_000;

/**
 * Wires the official Telegram adapter into a Chat SDK instance. The adapter
 * checks the webhook secret token, parses updates, de-duplicates redeliveries,
 * shows "typing…" in private chats and serialises each thread; the handler
 * below only maps verified private messages to the shared private-chat flow.
 *
 * Only private chats are answered. Groups and channels the bot is added to
 * are ignored: everything said there is visible to other people.
 */
export function createTelegramBot(deps: {
  config: TelegramChannelConfig;
  state: StateAdapter;
  conversation: DmConversation;
  logger?: Logger;
}) {
  const { config } = deps;
  // Every option is explicit so that stray TELEGRAM_* variables can never
  // loosen verification (e.g. TELEGRAM_ALLOW_UNVERIFIED_WEBHOOKS).
  const adapter = createTelegramAdapter({
    mode: config.mode,
    botToken: config.botToken,
    secretToken: config.secretToken,
    allowUnverifiedWebhooks: false,
    userName: config.botUserName,
    allowedUserIds: config.allowedUserIds,
    mentionOnReply: false,
    // The channel keeps its own bounded transcript; no second copy of every
    // message in the Chat SDK state store.
    persistThreadHistory: false,
    apiUrl: config.apiBaseUrl,
    logger: deps.logger,
  });

  const bot = new Chat({
    userName: config.botUserName,
    adapters: { telegram: adapter },
    state: deps.state,
    dedupeTtlMs: DEDUPE_TTL_MS,
    // Messages that arrive while a thread is busy wait their turn instead of being dropped.
    concurrency: "queue",
    logger: deps.logger ?? "warn",
  });

  bot.onDirectMessage(async (thread, message) => {
    const inbound = toInbound(thread, message);
    if (!inbound) return;
    await deps.conversation.handle(inbound, (text) => post(thread, text));
  });

  // The adapter routes "/start", "/stop", "/help"… here instead of to
  // onDirectMessage. In a private chat they join the same flow as text
  // (START/STOP handling, or the model for anything else).
  bot.onSlashCommand(async (event) => {
    const inbound = commandToInbound(event.channel.id, event.user, event.command, event.text, event.raw);
    if (!inbound) return;
    await deps.conversation.handle(inbound, async (text) => {
      await event.channel.post(text);
    });
  });

  return { bot, adapter };
}

/** A command typed in the user's own private chat, or null. */
export function commandToInbound(
  channelId: string,
  user: Message["author"],
  command: string,
  args: string,
  raw: unknown,
): DmInbound | null {
  const userId = user.userId;
  if (user.isMe || user.isBot === true || !userId || !/^\d{1,20}$/.test(userId)) return null;
  if (channelId !== `telegram:${userId}`) return null;
  const message = raw as { message_id?: unknown; chat?: { id?: unknown; type?: unknown } } | null;
  if (message?.chat?.type !== "private" || typeof message.message_id !== "number") return null;
  return {
    eventId: `${userId}:${message.message_id}`,
    principal: { channel: "telegram", externalUserId: userId, threadId: channelId },
    text: args ? `${command} ${args}` : command,
  };
}

export type TelegramBot = ReturnType<typeof createTelegramBot>;

/** Verified sender and text, or null for messages the bot must not answer. */
export function toInbound(thread: Thread, message: Message): DmInbound | null {
  const userId = message.author.userId;
  if (!thread.isDM || message.author.isMe || message.author.isBot === true) return null;
  if (!userId || !/^\d{1,20}$/.test(userId)) return null;
  // A private chat's id is the user's id; anything else is not their own chat.
  if (thread.id !== `telegram:${userId}`) return null;
  return {
    // "chatId:messageId": unique per bot, and the same for an edited message,
    // so an edit is not answered twice.
    eventId: message.id,
    principal: { channel: "telegram", externalUserId: userId, threadId: thread.id },
    text: message.text,
  };
}

async function post(thread: Thread, text: string) {
  // Plain string: sent as plain text, never parsed as Markdown.
  await thread.post(text);
}
