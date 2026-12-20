import type { ModelMessage } from "ai";
import type { ChannelTurnInput, ChannelTurnResult } from "@/ai/channel-agent";
import { createRateLimiter, type RateLimiter } from "@/ai/rate-limit";
import type { ApprovalOwner, ChannelRepository } from "@/infrastructure/db/channel-repository";
import { APPROVAL_TTL_MS, type BookingApprovals } from "./booking-approvals";
import type { ChannelPrincipal, MessagingChannel } from "./principal";
import { DM_MESSAGES_EN, formatApprovalRequest, formatConfirmation, formatDmReply, formatHandoff, type DmMessages } from "./text-format";

/**
 * Private-chat orchestration shared by every messaging channel (X DMs,
 * Telegram): decides what happens with one verified inbound message. Platform
 * plumbing (webhooks, signatures, threading) is the Chat SDK adapter's job;
 * booking rules are the domain's. This layer holds the channel policies:
 * opt-out, rate limits, history, routing CONFIRM/CANCEL to the server-side
 * approval flow instead of the model, and sending server-built links in
 * handoff mode.
 */

/** One inbound private message, after the adapter verified the webhook. */
export type DmInbound = {
  /** Platform message id: the de-duplication key (unique within the channel). */
  eventId: string;
  /** Sender, from the signed event. `threadId` is the Chat SDK thread id. */
  principal: ChannelPrincipal & { channel: MessagingChannel; threadId: string };
  text: string;
};

export type Reply = (text: string) => Promise<void>;

/** Bounds on what is kept and sent to the model. */
export const MAX_DM_HISTORY_MESSAGES = 30;
export const MAX_DM_INPUT_CHARS = 2_000;

const CONFIRM = /^\s*confirm\s*[.!]?\s*$/i;
const CANCEL = /^\s*cancel\s*[.!]?\s*$/i;
/** "STOP", "unsubscribe", or Telegram's "/stop" (optionally "/stop@BotName"). */
const STOP = /^\s*(?:\/stop(?:@\w+)?|stop|unsubscribe)\s*[.!]?\s*$/i;
/** "START", "unstop", or Telegram's "/start" with an optional deep-link payload. */
const START = /^\s*(?:\/start(?:@\w+)?(?:\s+\S+)?|start|unstop)\s*[.!]?\s*$/i;

export type DmConversationDeps = {
  channel: MessagingChannel;
  repository: ChannelRepository;
  /** Needed in in-chat mode, where CONFIRM books through the approval flow. */
  approvals: BookingApprovals;
  /** Runs one agent turn (see runChannelAgentTurn). */
  runAgent: (input: ChannelTurnInput) => Promise<ChannelTurnResult>;
  /**
   * Turns the same-site booking-form path from a handoff into an absolute
   * URL (the site's public origin). Required in handoff mode.
   */
  absoluteUrl?: (path: string) => string;
  botHandle?: string;
  /** Fixed replies in the site's language. Defaults to English. */
  messages?: DmMessages;
  rateLimiter?: RateLimiter;
  log?: (event: string, fields: Record<string, string | number | boolean>) => void;
};

export function createDmConversation(deps: DmConversationDeps) {
  const { channel, repository } = deps;
  const limiter = deps.rateLimiter ?? createRateLimiter({ limit: 12, windowMs: 60_000 });
  const messages = deps.messages ?? DM_MESSAGES_EN;
  const log = deps.log ?? defaultLog(channel);

  async function finish(message: DmInbound, outcome: string) {
    await repository.completeEvent(channel, message.eventId, outcome);
    log("handled", { kind: "dm", eventId: message.eventId, userId: message.principal.externalUserId, outcome });
  }

  async function handle(message: DmInbound, reply: Reply): Promise<void> {
    // Durable de-duplication across retries and instances.
    const first = await repository.recordEvent({
      channel,
      eventId: message.eventId,
      externalUserId: message.principal.externalUserId,
      kind: "dm",
    });
    if (!first) {
      log("duplicate", { kind: "dm", eventId: message.eventId });
      return;
    }

    const { externalUserId } = message.principal;
    const owner: ApprovalOwner = { channel, externalUserId, threadId: message.principal.threadId };
    const text = message.text.trim();

    if (STOP.test(text)) {
      await repository.setOptedOut(channel, externalUserId, true);
      await reply(messages.optedOut);
      return finish(message, "opted_out");
    }
    if (START.test(text)) {
      const wasOptedOut = await repository.isOptedOut(channel, externalUserId);
      await repository.setOptedOut(channel, externalUserId, false);
      await reply(wasOptedOut ? messages.optedIn : messages.welcome);
      return finish(message, wasOptedOut ? "opted_in" : "welcome");
    }
    if (await repository.isOptedOut(channel, externalUserId)) return finish(message, "ignored_opted_out");
    if (limiter.hit(`dm:${channel}:${externalUserId}`) > 0) return finish(message, "rate_limited");
    // Stickers without an emoji, empty captions…: nothing for the model to do.
    if (!text) {
      await reply(messages.emptyReply);
      return finish(message, "empty_message");
    }

    // CONFIRM / CANCEL never reach the model: trusted code decides.
    if (CONFIRM.test(text) || CANCEL.test(text)) {
      const answer = await decide(owner, CONFIRM.test(text) ? "confirm" : "cancel");
      await appendExchange(owner, text, answer.text);
      await reply(answer.text);
      return finish(message, answer.outcome);
    }

    const history = await repository.loadConversation(channel, owner.threadId);
    const userTurn: ModelMessage = { role: "user", content: text.slice(0, MAX_DM_INPUT_CHARS) };
    const turnMessages = boundDmHistory([...history, userTurn]);

    let result: ChannelTurnResult;
    let preparedNow = false;
    try {
      result = await deps.runAgent({
        mode: "dm",
        platform: channel,
        messages: turnMessages,
        sessionAccess: await repository.listGrants(channel, externalUserId),
        prepareBooking: async (booking) => {
          await deps.approvals.prepare(owner, message.eventId, booking);
          preparedNow = true;
        },
        botHandle: deps.botHandle,
      });
    } catch (error) {
      logError(channel, "dm agent failed", error);
      // The guest never saw a summary, so a booking prepared in this turn must
      // not be confirmable.
      if (preparedNow) await deps.approvals.cancel(owner).catch(() => undefined);
      await reply(messages.unavailable);
      return finish(message, "agent_error");
    }

    // A prepared booking is confirmed with an exact, server-written summary; a
    // handoff gets a server-built link. Neither comes from model text.
    let outgoing: string;
    let outcome: string;
    if (result.prepared) {
      outgoing = formatApprovalRequest(
        {
          review: result.prepared.review,
          guestName: result.prepared.guestName,
          expiresInMinutes: APPROVAL_TTL_MS / 60_000,
        },
        messages.labels,
      );
      outcome = "approval_requested";
    } else if (result.handoff) {
      if (!deps.absoluteUrl) throw new Error("Handoff mode needs absoluteUrl");
      outgoing = formatHandoff({ review: result.handoff.review, url: deps.absoluteUrl(result.handoff.formUrl) }, messages.labels);
      outcome = "handoff_sent";
    } else {
      outgoing = formatDmReply(result.text) || messages.emptyReply;
      outcome = "replied";
    }

    const serverText: ModelMessage[] =
      result.prepared || result.handoff ? [{ role: "assistant", content: outgoing }] : [];
    await repository.saveConversation(owner, boundDmHistory([...turnMessages, ...result.responseMessages, ...serverText]));
    await reply(outgoing);
    return finish(message, outcome);
  }

  async function decide(owner: ApprovalOwner, action: "confirm" | "cancel"): Promise<{ text: string; outcome: string }> {
    if (action === "cancel") {
      const outcome = await deps.approvals.cancel(owner);
      if (outcome.kind === "cancelled") return { text: messages.cancelled, outcome: "approval_cancelled" };
      if (outcome.kind === "expired") return { text: messages.expired, outcome: "approval_expired" };
      return { text: messages.nothingToConfirm, outcome: "nothing_pending" };
    }
    try {
      const outcome = await deps.approvals.confirm(owner);
      switch (outcome.kind) {
        case "confirmed":
          return { text: formatConfirmation(outcome.booking, messages.labels), outcome: "booking_confirmed" };
        case "slot_unavailable":
          return { text: messages.slotTaken, outcome: "slot_unavailable" };
        case "expired":
          return { text: messages.expired, outcome: "approval_expired" };
        case "nothing_pending":
          return { text: messages.nothingToConfirm, outcome: "nothing_pending" };
      }
    } catch (error) {
      logError(channel, "confirm failed", error);
      return { text: messages.unavailable, outcome: "confirm_error" };
    }
  }

  /** Keeps the model's view of the conversation in step with what the guest saw. */
  async function appendExchange(owner: ApprovalOwner, userText: string, assistantText: string) {
    const history = await repository.loadConversation(channel, owner.threadId);
    await repository.saveConversation(
      owner,
      boundDmHistory([
        ...history,
        { role: "user", content: userText },
        { role: "assistant", content: `[System message sent to the guest] ${assistantText}` },
      ]),
    );
  }

  return { handle };
}

export type DmConversation = ReturnType<typeof createDmConversation>;

/**
 * Keeps the most recent messages, starting at a user message so that tool
 * results never lose their tool calls.
 */
export function boundDmHistory(messages: ModelMessage[]): ModelMessage[] {
  if (messages.length <= MAX_DM_HISTORY_MESSAGES) return messages;
  const recent = messages.slice(-MAX_DM_HISTORY_MESSAGES);
  const firstUser = recent.findIndex((m) => m.role === "user");
  return firstUser >= 0 ? recent.slice(firstUser) : [];
}

function defaultLog(channel: MessagingChannel) {
  return (event: string, fields: Record<string, string | number | boolean>) => {
    if (process.env.NODE_ENV === "test") return;
    console.info(`[${channel}] ${event}`, JSON.stringify(fields));
  };
}

/** Logs error class and message only: never payloads, tokens or message text. */
export function logError(channel: MessagingChannel, context: string, error: unknown) {
  if (process.env.NODE_ENV === "test" && !process.env.CHANNEL_DEBUG && !process.env.X_DEBUG) return;
  console.error(`[${channel}] ${context}:`, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
}
