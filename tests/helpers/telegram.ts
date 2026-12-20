import { randomInt } from "node:crypto";
import { createMemoryState } from "@chat-adapter/state-memory";
import { ConsoleLogger } from "chat";
import type { Sql } from "postgres";
import { vi } from "vitest";
import { runChannelAgentTurn } from "@/ai/channel-agent";
import { STUDIO_TIMEZONE } from "@/ai/config";
import { createBookingApprovals } from "@/channels/booking-approvals";
import { createDmConversation } from "@/channels/dm-conversation";
import { createTelegramBot } from "@/channels/telegram/bot";
import type { TelegramChannelConfig } from "@/channels/telegram/config";
import { createBookingCapability, type SlotDetails } from "@/domain/booking";
import { createBookingRepository } from "@/infrastructure/db/booking-repository";
import { createChannelRepository, type ApprovalOwner } from "@/infrastructure/db/channel-repository";
import type { BookingMode } from "@/instance/config";
import { scriptedGenerateModel } from "./x";

export const TELEGRAM_SIGNING_SECRET = "telegram-channel-test-signing-secret-0123456789";
export const TELEGRAM_SECRET_TOKEN = "telegram_webhook_secret_token_for_tests_0123456789";
const API_BASE = "https://telegram-api.test";
const WEBHOOK_URL = "https://instantbooking.test/api/webhooks/telegram";
const BOT = { id: 7_000_000_001, username: "MotionStudioTestBot", first_name: "Motion Studio" };

export type TelegramUser = { id: number; firstName: string };
export type SentTelegramMessage = { chatId: string; text: string; parseMode?: string };

/** A fresh Telegram user with a unique id, so test runs never share state. */
export function newTelegramUser(firstName: string): TelegramUser {
  return { id: 5_000_000_000 + randomInt(1_000_000_000), firstName };
}

/**
 * A minimal in-memory stand-in for the Telegram Bot API methods the adapter
 * calls. The adapter is pointed at it with `apiUrl`, so everything above the
 * HTTP call is the production code path. It never contacts Telegram.
 */
function createFakeTelegramApi() {
  const sent: SentTelegramMessage[] = [];
  const calls: string[] = [];
  let nextMessageId = 1_000;

  async function handle(request: Request): Promise<Response> {
    const method = new URL(request.url).pathname.split("/").at(-1) ?? "";
    calls.push(method);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    switch (method) {
      case "getMe":
        return ok({ ...BOT, is_bot: true });
      case "sendMessage": {
        const chatId = String(body.chat_id);
        const text = String(body.text ?? "");
        sent.push({ chatId, text, parseMode: body.parse_mode as string | undefined });
        return ok({
          message_id: nextMessageId++,
          date: Math.floor(Date.now() / 1000),
          chat: { id: Number(chatId), type: "private" },
          from: { ...BOT, is_bot: true },
          text,
        });
      }
      case "getWebhookInfo":
        return ok({ url: WEBHOOK_URL, has_custom_certificate: false, pending_update_count: 0 });
      default:
        // sendChatAction (typing), setMessageReaction…
        return ok(true);
    }
  }

  return { handle, sent, calls };
}

function ok(result: unknown) {
  return Response.json({ ok: true, result });
}

/**
 * The Telegram channel as production wires it (official adapter + Chat SDK +
 * shared private-chat flow + approvals + real booking capability and
 * database), with the Bot API replaced by the fake and the model by a script.
 */
export function createTelegramHarness(
  sql: Sql,
  options: { now: string; bookingMode?: BookingMode; allowedUserIds?: string[] },
) {
  const clock = { now: new Date(options.now) };
  const now = () => clock.now;
  const config: TelegramChannelConfig = {
    mode: "webhook",
    botToken: "7000000001:test-token-not-real-0123456789abcdefghij",
    secretToken: TELEGRAM_SECRET_TOKEN,
    botUserName: BOT.username,
    allowedUserIds: options.allowedUserIds ?? [],
    apiBaseUrl: API_BASE,
  };

  const api = createFakeTelegramApi();
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.startsWith(API_BASE)) return api.handle(request);
    return realFetch(input, init);
  });

  const capability = createBookingCapability({ repository: createBookingRepository(sql), now });
  const repository = createChannelRepository(sql);
  const approvals = createBookingApprovals({ repository, capability, signingSecret: TELEGRAM_SIGNING_SECRET, now });
  const llm = scriptedGenerateModel();
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const bookingFormPath = (slot: SlotDetails) => `/?slot=${encodeURIComponent(slot.id)}#book`;

  const conversation = createDmConversation({
    channel: "telegram",
    repository,
    approvals,
    runAgent: (input) =>
      runChannelAgentTurn(
        {
          model: llm.model,
          capability,
          signingSecret: TELEGRAM_SIGNING_SECRET,
          timeZone: STUDIO_TIMEZONE,
          horizonDays: 31,
          bookingMode: options.bookingMode,
          bookingFormPath,
          now,
        },
        input,
      ),
    absoluteUrl: (path) => new URL(path, "https://studio.example").toString(),
    botHandle: config.botUserName,
    log: (event, fields) => events.push({ event, fields }),
  });

  const { bot } = createTelegramBot({
    config,
    state: createMemoryState(),
    conversation,
    logger: new ConsoleLogger("silent"),
  });

  const pending: Promise<unknown>[] = [];
  let updateId = randomInt(1_000_000);
  let messageId = 1;

  async function deliver(update: unknown, secret: string | null = TELEGRAM_SECRET_TOKEN): Promise<Response> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (secret !== null) headers["x-telegram-bot-api-secret-token"] = secret;
    const response = await bot.webhooks.telegram(
      new Request(WEBHOOK_URL, { method: "POST", headers, body: JSON.stringify(update) }),
      { waitUntil: (task) => void pending.push(task) },
    );
    while (pending.length > 0) await Promise.allSettled(pending.splice(0));
    return response;
  }

  /** A private-chat update from `user` (text messages; "/cmd" gets a bot_command entity). */
  function privateUpdate(user: TelegramUser, text: string, opts: { messageId?: number; edited?: boolean; chatType?: string } = {}) {
    const command = text.match(/^\/\w+(@\w+)?/);
    const message = {
      message_id: opts.messageId ?? messageId++,
      from: { id: user.id, is_bot: false, first_name: user.firstName },
      chat:
        (opts.chatType ?? "private") === "private"
          ? { id: user.id, type: "private", first_name: user.firstName }
          : { id: -1_000_000_000_000 - user.id, type: opts.chatType, title: "Some group" },
      date: Math.floor(clock.now.getTime() / 1000),
      text,
      ...(command ? { entities: [{ type: "bot_command", offset: 0, length: command[0].length }] } : {}),
      ...(opts.edited ? { edit_date: Math.floor(clock.now.getTime() / 1000) + 5 } : {}),
    };
    return { update_id: updateId++, [opts.edited ? "edited_message" : "message"]: message };
  }

  const sentTo = (user: TelegramUser) => api.sent.filter((m) => m.chatId === String(user.id));

  return {
    clock,
    config,
    api,
    llm,
    events,
    repository,
    deliver,
    privateUpdate,
    sentTo,
    owner: (user: TelegramUser): ApprovalOwner => ({
      channel: "telegram",
      externalUserId: String(user.id),
      threadId: `telegram:${user.id}`,
    }),
    /** Sends a private message from `user`; returns the bot's new messages to them. */
    async dm(user: TelegramUser, text: string, opts: { messageId?: number; times?: number } = {}) {
      const before = sentTo(user).length;
      const update = privateUpdate(user, text, opts);
      const responses = [];
      for (let i = 0; i < (opts.times ?? 1); i++) responses.push(await deliver(update));
      return { responses, replies: sentTo(user).slice(before).map((m) => m.text) };
    },
    async cleanup(users: TelegramUser[]) {
      vi.unstubAllGlobals();
      const ids = users.map((u) => String(u.id));
      await sql`delete from public.channel_booking_grants where channel = 'telegram' and external_user_id = any(${ids})`;
      await sql`delete from public.channel_booking_approvals where channel = 'telegram' and external_user_id = any(${ids})`;
      await sql`delete from public.channel_conversations where channel = 'telegram' and external_user_id = any(${ids})`;
      await sql`delete from public.channel_principals where channel = 'telegram' and external_user_id = any(${ids})`;
      await sql`delete from public.channel_events where channel = 'telegram' and external_user_id = any(${ids})`;
    },
  };
}

export type TelegramHarness = ReturnType<typeof createTelegramHarness>;
