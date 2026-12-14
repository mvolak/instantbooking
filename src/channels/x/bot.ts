import { createXAdapter } from "@chat-adapter/x";
import { Chat, type Logger, type Message, type StateAdapter, type Thread } from "chat";
import type { XChannelConfig } from "./config";
import type { XConversation, XInbound } from "./conversation";

/** Chat SDK de-duplication window for platform redeliveries. */
const DEDUPE_TTL_MS = 24 * 60 * 60_000;

/**
 * Wires the official X adapter into a Chat SDK instance. The adapter verifies
 * webhooks (CRC and x-twitter-webhooks-signature), parses events, de-duplicates
 * redeliveries, skips the bot's own messages and serialises each thread; the
 * handlers below only map verified messages to the channel orchestration.
 */
export function createXBot(deps: {
  config: XChannelConfig;
  state: StateAdapter;
  conversation: XConversation;
  logger?: Logger;
}) {
  const { config } = deps;
  const adapter = createXAdapter({
    consumerSecret: config.consumerSecret,
    userAccessToken: config.userAccessToken,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    refreshToken: config.refreshToken,
    encryptionKey: config.encryptionKey,
    userId: config.botUserId,
    userName: config.botUserName,
    apiBaseUrl: config.apiBaseUrl,
    logger: deps.logger,
  });

  const bot = new Chat({
    userName: config.botUserName,
    adapters: { x: adapter },
    state: deps.state,
    dedupeTtlMs: DEDUPE_TTL_MS,
    // Messages that arrive while a thread is busy wait their turn instead of being dropped.
    concurrency: "queue",
    logger: deps.logger ?? "warn",
  });

  bot.onDirectMessage(async (thread, message) => {
    const inbound = toInbound(thread, message, config.botUserId);
    // A DM thread is keyed by the other participant; anything else is not theirs.
    if (!inbound || thread.id !== `x:dm:${inbound.principal.externalUserId}`) return;
    await deps.conversation.handleDirectMessage(inbound, (text) => post(thread, text));
  });

  bot.onNewMention(async (thread, message) => {
    if (thread.isDM) return;
    const inbound = toInbound(thread, message, config.botUserId);
    if (!inbound) return;
    await deps.conversation.handleMention(inbound, (text) => post(thread, text));
  });

  return bot;
}

export type XBot = ReturnType<typeof createXBot>;

/** Verified sender and text, or null for messages the bot must not answer. */
function toInbound(thread: Thread, message: Message, botUserId: string): XInbound | null {
  const userId = message.author.userId;
  // The adapter flags its own echoes; also ignore anything else from the bot account.
  if (message.author.isMe || !userId || userId === "unknown" || userId === botUserId) return null;
  return {
    eventId: message.id,
    principal: { channel: "x", externalUserId: userId, threadId: thread.id },
    text: message.text,
  };
}

async function post(thread: Thread, text: string) {
  await thread.post(text);
}
