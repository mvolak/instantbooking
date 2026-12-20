import type { ChannelTurnInput, ChannelTurnResult } from "@/ai/channel-agent";
import { createRateLimiter, type RateLimiter } from "@/ai/rate-limit";
import type { ChannelRepository } from "@/infrastructure/db/channel-repository";
import type { BookingApprovals } from "../booking-approvals";
import {
  boundDmHistory,
  createDmConversation,
  logError,
  MAX_DM_HISTORY_MESSAGES,
  MAX_DM_INPUT_CHARS,
  type DmInbound,
  type Reply,
} from "../dm-conversation";
import { formatPublicReply } from "./format";

/**
 * Channel orchestration for X. Direct messages use the shared private-chat
 * flow (`../dm-conversation`); public mentions are X-only: single-shot,
 * read-only and switched off unless `X_PUBLIC_REPLIES=on`.
 */

/** One inbound X message, after the adapter verified the webhook. */
export type XInbound = DmInbound & { principal: { channel: "x" } };

export type { Reply };

/** Bounds on what is kept and sent to the model (shared with other channels). */
export const MAX_X_HISTORY_MESSAGES = MAX_DM_HISTORY_MESSAGES;
export const MAX_X_INPUT_CHARS = MAX_DM_INPUT_CHARS;
export const boundXHistory = boundDmHistory;

export type XConversationDeps = {
  repository: ChannelRepository;
  approvals: BookingApprovals;
  /** Runs one agent turn (see runChannelAgentTurn). */
  runAgent: (input: ChannelTurnInput) => Promise<ChannelTurnResult>;
  /** Absolute booking-form links in handoff mode (see createDmConversation). */
  absoluteUrl?: (path: string) => string;
  botUserName: string;
  publicReplies: boolean;
  dmRateLimiter?: RateLimiter;
  mentionRateLimiter?: RateLimiter;
  log?: (event: string, fields: Record<string, string | number | boolean>) => void;
};

export function createXConversation(deps: XConversationDeps) {
  const mentionLimiter = deps.mentionRateLimiter ?? createRateLimiter({ limit: 3, windowMs: 60_000 });
  const log = deps.log ?? defaultLog;

  const dm = createDmConversation({
    channel: "x",
    repository: deps.repository,
    approvals: deps.approvals,
    runAgent: deps.runAgent,
    absoluteUrl: deps.absoluteUrl,
    botHandle: deps.botUserName,
    rateLimiter: deps.dmRateLimiter,
    log,
  });

  async function finish(message: XInbound, outcome: string) {
    await deps.repository.completeEvent("x", message.eventId, outcome);
    log("handled", { kind: "mention", eventId: message.eventId, userId: message.principal.externalUserId, outcome });
  }

  async function handleMention(message: XInbound, reply: Reply): Promise<void> {
    const first = await deps.repository.recordEvent({
      channel: "x",
      eventId: message.eventId,
      externalUserId: message.principal.externalUserId,
      kind: "mention",
    });
    if (!first) {
      log("duplicate", { kind: "mention", eventId: message.eventId });
      return;
    }
    const { externalUserId } = message.principal;
    if (!deps.publicReplies) return finish(message, "public_replies_disabled");
    if (await deps.repository.isOptedOut("x", externalUserId)) return finish(message, "ignored_opted_out");
    if (mentionLimiter.hit(`mention:${externalUserId}`) > 0) return finish(message, "rate_limited");

    // Public replies are single-shot: no stored history, no personal data,
    // read-only tools (see runChannelAgentTurn).
    const question = stripLeadingHandles(message.text).slice(0, MAX_X_INPUT_CHARS);
    try {
      const result = await deps.runAgent({
        mode: "public",
        platform: "x",
        messages: [{ role: "user", content: question }],
        botHandle: deps.botUserName,
      });
      const text = formatPublicReply(result.text);
      if (!text) return finish(message, "empty_reply");
      await reply(text);
      return finish(message, "replied");
    } catch (error) {
      // No public error replies: stay quiet rather than add noise.
      logError("x", "mention agent failed", error);
      return finish(message, "agent_error");
    }
  }

  return { handleDirectMessage: dm.handle, handleMention };
}

export type XConversation = ReturnType<typeof createXConversation>;

/** "@MotionStudioBot @friend Do you have…" → "Do you have…". */
export function stripLeadingHandles(text: string): string {
  return text.replace(/^(\s*@\w+)+\s*/, "").trim() || text.trim();
}

function defaultLog(event: string, fields: Record<string, string | number | boolean>) {
  if (process.env.NODE_ENV === "test") return;
  console.info(`[x] ${event}`, JSON.stringify(fields));
}
