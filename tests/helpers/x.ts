import { randomInt } from "node:crypto";
import { createMemoryState } from "@chat-adapter/state-memory";
import { MockLanguageModelV4 } from "ai/test";
import { ConsoleLogger } from "chat";
import type { Sql } from "postgres";
import { vi } from "vitest";
import { runChannelAgentTurn } from "@/ai/channel-agent";
import { STUDIO_TIMEZONE } from "@/ai/config";
import { createBookingApprovals } from "@/channels/booking-approvals";
import { createXBot } from "@/channels/x/bot";
import { X_SIMULATOR, type XChannelConfig } from "@/channels/x/config";
import { createXConversation } from "@/channels/x/conversation";
import { dmEnvelope, mentionEnvelope, signedWebhookRequest, simId, type SimUser } from "@/channels/x/simulator/events";
import { createFakeXApi, type SentDm, type SentPost } from "@/channels/x/simulator/fake-x-api";
import { createBookingCapability } from "@/domain/booking";
import { createBookingRepository } from "@/infrastructure/db/booking-repository";
import { createChannelRepository, type ApprovalOwner } from "@/infrastructure/db/channel-repository";
import type { ModelCall, Turn } from "./agent";

export const X_SECRET = "x-channel-test-signing-secret-0123456789abcdef";
const API_BASE = "https://x-api.test";
const WEBHOOK_URL = "https://instantbooking.test/api/webhooks/x";

/**
 * Like `scriptedModel`, for `generateText`: each model call consumes the next
 * scripted turn (written with the same `say` / `callTool` helpers).
 */
export function scriptedGenerateModel() {
  const turns: Turn[] = [];
  const calls: ModelCall[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (call) => {
      calls.push(call);
      const turn = turns.shift();
      if (!turn) throw new Error(`Unexpected model call #${calls.length}`);
      const parts = turn(call);
      const content: unknown[] = [];
      let finish: Record<string, unknown> = {};
      for (const part of parts) {
        if (part.type === "text-delta") {
          const last = content.at(-1) as { type: string; text: string } | undefined;
          if (last?.type === "text") last.text += part.delta as string;
          else content.push({ type: "text", text: part.delta });
        } else if (part.type === "tool-call") {
          content.push({ type: "tool-call", toolCallId: part.toolCallId, toolName: part.toolName, input: part.input });
        } else if (part.type === "finish") {
          finish = part;
        }
      }
      return { content, finishReason: finish.finishReason, usage: finish.usage, warnings: [] } as never;
    },
  });
  return {
    model,
    calls,
    /** Queues model behaviour for the next calls. */
    script: (...next: Turn[]) => turns.push(...next),
    /** Model calls not yet consumed (should be 0 at the end of a scenario). */
    remaining: () => turns.length,
  };
}

/** A fresh X user with a unique numeric id, so test runs never share state. */
export function newXUser(name: string): SimUser {
  const id = `7${Array.from({ length: 18 }, () => randomInt(10)).join("")}`;
  return { id, username: `${name.toLowerCase()}_${id.slice(-4)}`, name };
}

/**
 * The X channel as production wires it (official adapter + Chat SDK +
 * orchestration + approvals + real booking capability and database), with the
 * X API replaced by the fake and the model by a script.
 */
export function createXHarness(sql: Sql, options: { now: string; publicReplies?: boolean }) {
  const clock = { now: new Date(options.now) };
  const now = () => clock.now;
  const config: XChannelConfig = {
    mode: "simulator",
    publicReplies: options.publicReplies ?? true,
    consumerSecret: X_SIMULATOR.consumerSecret,
    userAccessToken: X_SIMULATOR.userAccessToken,
    botUserId: X_SIMULATOR.botUserId,
    botUserName: X_SIMULATOR.botUserName,
    apiBaseUrl: API_BASE,
  };
  const bot = { id: config.botUserId, username: config.botUserName, name: "Motion Studio" };

  const pending: Promise<unknown>[] = [];
  const api = createFakeXApi({
    bot,
    // Deliver X's `dm.sent` echo of every bot DM, as X does.
    onDmSent: (dm) => {
      if (!echoes) return;
      const envelope = dmEnvelope({ eventId: dm.id, sender: bot, recipientId: dm.participantId, text: dm.text, eventType: "dm.sent" });
      pending.push(deliverOnce(envelope));
    },
  });
  let echoes = true;

  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.startsWith(API_BASE)) return api.handle(request);
    return realFetch(input, init);
  });

  const capability = createBookingCapability({ repository: createBookingRepository(sql), now });
  const repository = createChannelRepository(sql);
  const approvals = createBookingApprovals({ repository, capability, signingSecret: X_SECRET, now });
  const llm = scriptedGenerateModel();
  const events: { event: string; fields: Record<string, unknown> }[] = [];

  const conversation = createXConversation({
    repository,
    approvals,
    runAgent: (input) =>
      runChannelAgentTurn(
        { model: llm.model, capability, signingSecret: X_SECRET, timeZone: STUDIO_TIMEZONE, horizonDays: 31, now },
        input,
      ),
    botUserName: config.botUserName,
    publicReplies: config.publicReplies,
    log: (event, fields) => events.push({ event, fields }),
  });

  /** A Chat SDK instance; a second one models another serverless instance with its own memory. */
  const newBot = () =>
    createXBot({ config, state: createMemoryState(), conversation, logger: new ConsoleLogger("silent") });
  let xbot = newBot();

  async function deliverOnce(envelope: unknown, signature?: string): Promise<Response> {
    return xbot.webhooks.x(signedWebhookRequest(WEBHOOK_URL, config.consumerSecret, envelope, signature), {
      waitUntil: (task) => {
        pending.push(task);
      },
    });
  }

  /** Waits for all handler work (including work started by that work). */
  async function settle() {
    while (pending.length > 0) await Promise.allSettled(pending.splice(0));
  }

  const dmsTo = (user: SimUser) =>
    api.outbound().filter((m): m is SentDm => m.kind === "dm" && m.participantId === user.id);
  const posts = () => api.outbound().filter((m): m is SentPost => m.kind === "post");

  return {
    clock,
    config,
    api,
    llm,
    events,
    repository,
    capability,
    approvals,
    /** Replaces the Chat SDK instance (fresh in-memory de-duplication). */
    restartBot: () => {
      xbot = newBot();
    },
    setEchoes: (on: boolean) => {
      echoes = on;
    },
    owner: (user: SimUser): ApprovalOwner => ({ channel: "x", externalUserId: user.id, threadId: `x:dm:${user.id}` }),
    deliver: async (envelope: unknown, opts: { signature?: string; times?: number } = {}) => {
      const responses = await Promise.all(
        Array.from({ length: opts.times ?? 1 }, () => deliverOnce(envelope, opts.signature)),
      );
      await settle();
      return responses;
    },
    /** Sends a DM from `user`; returns the bot's new DMs to them. */
    dm: async (user: SimUser, text: string, opts: { eventId?: string; times?: number } = {}) => {
      const before = dmsTo(user).length;
      const envelope = dmEnvelope({
        eventId: opts.eventId ?? simId(),
        sender: user,
        recipientId: config.botUserId,
        text,
        at: clock.now,
      });
      const responses = await Promise.all(Array.from({ length: opts.times ?? 1 }, () => deliverOnce(envelope)));
      await settle();
      return { responses, replies: dmsTo(user).slice(before).map((m) => m.text) };
    },
    /** Posts a public mention from `user`; returns the bot's new public posts. */
    mention: async (user: SimUser, text: string, opts: { postId?: string } = {}) => {
      const before = posts().length;
      const postId = opts.postId ?? simId();
      await deliverOnce(mentionEnvelope({ postId, author: user, text: `@${config.botUserName} ${text}` }));
      await settle();
      return { postId, replies: posts().slice(before) };
    },
    dmsTo,
    posts,
    async cleanup(users: SimUser[]) {
      vi.unstubAllGlobals();
      const ids = users.map((u) => u.id);
      await sql`delete from public.channel_booking_grants where external_user_id = any(${ids})`;
      await sql`delete from public.channel_booking_approvals where external_user_id = any(${ids})`;
      await sql`delete from public.channel_conversations where external_user_id = any(${ids})`;
      await sql`delete from public.channel_principals where external_user_id = any(${ids})`;
      await sql`delete from public.channel_events where external_user_id = any(${ids})`;
    },
  };
}

export type XHarness = ReturnType<typeof createXHarness>;
