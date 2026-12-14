import type { ModelMessage } from "ai";
import type { ChannelTurnInput, ChannelTurnResult } from "@/ai/channel-agent";
import { createRateLimiter, type RateLimiter } from "@/ai/rate-limit";
import type { ApprovalOwner, ChannelRepository } from "@/infrastructure/db/channel-repository";
import { APPROVAL_TTL_MS, type BookingApprovals } from "../booking-approvals";
import type { ChannelPrincipal } from "../principal";
import { formatApprovalRequest, formatConfirmation, formatDmReply, formatPublicReply, X_MESSAGES } from "./format";

/**
 * Channel orchestration for X: decides what happens with one verified inbound
 * message. Platform plumbing (webhooks, signatures, threading) is the Chat SDK
 * adapter's job; booking rules are the domain's. This layer holds the channel
 * policies: public vs private, opt-out, rate limits, history, and routing
 * CONFIRM/CANCEL to the server-side approval flow instead of the model.
 */

/** One inbound X message, after the adapter verified the webhook. */
export type XInbound = {
  /** Platform message id (post id or DM event id): the de-duplication key. */
  eventId: string;
  /** Sender, from the signed event. `threadId` is the Chat SDK thread id. */
  principal: ChannelPrincipal & { channel: "x"; threadId: string };
  text: string;
};

export type Reply = (text: string) => Promise<void>;

/** Bounds on what is kept and sent to the model. */
export const MAX_X_HISTORY_MESSAGES = 30;
export const MAX_X_INPUT_CHARS = 2_000;

const CONFIRM = /^\s*confirm\s*[.!]?\s*$/i;
const CANCEL = /^\s*cancel\s*[.!]?\s*$/i;
const STOP = /^\s*(stop|unsubscribe)\s*[.!]?\s*$/i;
const START = /^\s*(start|unstop)\s*[.!]?\s*$/i;

export type XConversationDeps = {
  repository: ChannelRepository;
  approvals: BookingApprovals;
  /** Runs one agent turn (see runChannelAgentTurn). */
  runAgent: (input: ChannelTurnInput) => Promise<ChannelTurnResult>;
  botUserName: string;
  publicReplies: boolean;
  dmRateLimiter?: RateLimiter;
  mentionRateLimiter?: RateLimiter;
  log?: (event: string, fields: Record<string, string | number | boolean>) => void;
};

export function createXConversation(deps: XConversationDeps) {
  const dmLimiter = deps.dmRateLimiter ?? createRateLimiter({ limit: 12, windowMs: 60_000 });
  const mentionLimiter = deps.mentionRateLimiter ?? createRateLimiter({ limit: 3, windowMs: 60_000 });
  const log = deps.log ?? defaultLog;

  /** Durable de-duplication across retries and instances; false for a repeat. */
  async function firstDelivery(message: XInbound, kind: "dm" | "mention") {
    const first = await deps.repository.recordEvent({
      channel: "x",
      eventId: message.eventId,
      externalUserId: message.principal.externalUserId,
      kind,
    });
    if (!first) log("duplicate", { kind, eventId: message.eventId });
    return first;
  }

  async function finish(message: XInbound, kind: "dm" | "mention", outcome: string) {
    await deps.repository.completeEvent("x", message.eventId, outcome);
    log("handled", { kind, eventId: message.eventId, userId: message.principal.externalUserId, outcome });
  }

  async function handleDirectMessage(message: XInbound, reply: Reply): Promise<void> {
    if (!(await firstDelivery(message, "dm"))) return;
    const { externalUserId } = message.principal;
    const owner: ApprovalOwner = { channel: "x", externalUserId, threadId: message.principal.threadId };
    const text = message.text.trim();

    if (STOP.test(text)) {
      await deps.repository.setOptedOut("x", externalUserId, true);
      await reply(X_MESSAGES.optedOut);
      return finish(message, "dm", "opted_out");
    }
    if (START.test(text)) {
      await deps.repository.setOptedOut("x", externalUserId, false);
      await reply(X_MESSAGES.optedIn);
      return finish(message, "dm", "opted_in");
    }
    if (await deps.repository.isOptedOut("x", externalUserId)) return finish(message, "dm", "ignored_opted_out");
    if (dmLimiter.hit(`dm:${externalUserId}`) > 0) return finish(message, "dm", "rate_limited");

    // CONFIRM / CANCEL never reach the model: trusted code decides.
    if (CONFIRM.test(text) || CANCEL.test(text)) {
      const answer = await decide(owner, CONFIRM.test(text) ? "confirm" : "cancel");
      await appendExchange(owner, text, answer.text);
      await reply(answer.text);
      return finish(message, "dm", answer.outcome);
    }

    const history = await deps.repository.loadConversation("x", owner.threadId);
    const userTurn: ModelMessage = { role: "user", content: text.slice(0, MAX_X_INPUT_CHARS) };
    const messages = boundXHistory([...history, userTurn]);

    let result: ChannelTurnResult;
    let preparedNow = false;
    try {
      result = await deps.runAgent({
        mode: "x-dm",
        messages,
        sessionAccess: await deps.repository.listGrants("x", externalUserId),
        prepareBooking: async (booking) => {
          await deps.approvals.prepare(owner, message.eventId, booking);
          preparedNow = true;
        },
        botHandle: deps.botUserName,
      });
    } catch (error) {
      logError("dm agent failed", error);
      // The guest never saw a summary, so a booking prepared in this turn must
      // not be confirmable.
      if (preparedNow) await deps.approvals.cancel(owner).catch(() => undefined);
      await reply(X_MESSAGES.unavailable);
      return finish(message, "dm", "agent_error");
    }

    // A prepared booking is confirmed with an exact, server-written summary.
    const outgoing = result.prepared
      ? formatApprovalRequest({
          review: result.prepared.review,
          guestName: result.prepared.guestName,
          expiresInMinutes: APPROVAL_TTL_MS / 60_000,
        })
      : formatDmReply(result.text) || X_MESSAGES.emptyReply;

    const assistantText: ModelMessage[] = result.prepared ? [{ role: "assistant", content: outgoing }] : [];
    await deps.repository.saveConversation(
      owner,
      boundXHistory([...messages, ...result.responseMessages, ...assistantText]),
    );
    await reply(outgoing);
    return finish(message, "dm", result.prepared ? "approval_requested" : "replied");
  }

  async function handleMention(message: XInbound, reply: Reply): Promise<void> {
    if (!(await firstDelivery(message, "mention"))) return;
    const { externalUserId } = message.principal;
    if (!deps.publicReplies) return finish(message, "mention", "public_replies_disabled");
    if (await deps.repository.isOptedOut("x", externalUserId)) return finish(message, "mention", "ignored_opted_out");
    if (mentionLimiter.hit(`mention:${externalUserId}`) > 0) return finish(message, "mention", "rate_limited");

    // Public replies are single-shot: no stored history, no personal data,
    // read-only tools (see runChannelAgentTurn).
    const question = stripLeadingHandles(message.text).slice(0, MAX_X_INPUT_CHARS);
    try {
      const result = await deps.runAgent({
        mode: "x-public",
        messages: [{ role: "user", content: question }],
        botHandle: deps.botUserName,
      });
      const text = formatPublicReply(result.text);
      if (!text) return finish(message, "mention", "empty_reply");
      await reply(text);
      return finish(message, "mention", "replied");
    } catch (error) {
      // No public error replies: stay quiet rather than add noise.
      logError("mention agent failed", error);
      return finish(message, "mention", "agent_error");
    }
  }

  async function decide(owner: ApprovalOwner, action: "confirm" | "cancel"): Promise<{ text: string; outcome: string }> {
    if (action === "cancel") {
      const outcome = await deps.approvals.cancel(owner);
      if (outcome.kind === "cancelled") return { text: X_MESSAGES.cancelled, outcome: "approval_cancelled" };
      if (outcome.kind === "expired") return { text: X_MESSAGES.expired, outcome: "approval_expired" };
      return { text: X_MESSAGES.nothingToConfirm, outcome: "nothing_pending" };
    }
    try {
      const outcome = await deps.approvals.confirm(owner);
      switch (outcome.kind) {
        case "confirmed":
          return { text: formatConfirmation(outcome.booking), outcome: "booking_confirmed" };
        case "slot_unavailable":
          return { text: X_MESSAGES.slotTaken, outcome: "slot_unavailable" };
        case "expired":
          return { text: X_MESSAGES.expired, outcome: "approval_expired" };
        case "nothing_pending":
          return { text: X_MESSAGES.nothingToConfirm, outcome: "nothing_pending" };
      }
    } catch (error) {
      logError("confirm failed", error);
      return { text: X_MESSAGES.unavailable, outcome: "confirm_error" };
    }
  }

  /** Keeps the model's view of the conversation in step with what the guest saw. */
  async function appendExchange(owner: ApprovalOwner, userText: string, assistantText: string) {
    const history = await deps.repository.loadConversation("x", owner.threadId);
    await deps.repository.saveConversation(
      owner,
      boundXHistory([
        ...history,
        { role: "user", content: userText },
        { role: "assistant", content: `[System message sent to the guest] ${assistantText}` },
      ]),
    );
  }

  return { handleDirectMessage, handleMention };
}

export type XConversation = ReturnType<typeof createXConversation>;

/**
 * Keeps the most recent messages, starting at a user message so that tool
 * results never lose their tool calls.
 */
export function boundXHistory(messages: ModelMessage[]): ModelMessage[] {
  if (messages.length <= MAX_X_HISTORY_MESSAGES) return messages;
  const recent = messages.slice(-MAX_X_HISTORY_MESSAGES);
  const firstUser = recent.findIndex((m) => m.role === "user");
  return firstUser >= 0 ? recent.slice(firstUser) : [];
}

/** "@MotionStudioBot @friend Do you have…" → "Do you have…". */
export function stripLeadingHandles(text: string): string {
  return text.replace(/^(\s*@\w+)+\s*/, "").trim() || text.trim();
}

function defaultLog(event: string, fields: Record<string, string | number | boolean>) {
  if (process.env.NODE_ENV === "test") return;
  console.info(`[x] ${event}`, JSON.stringify(fields));
}

/** Logs error class and message only: never payloads, tokens or message text. */
function logError(context: string, error: unknown) {
  if (process.env.NODE_ENV === "test" && !process.env.X_DEBUG) return;
  console.error(`[x] ${context}:`, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
}
