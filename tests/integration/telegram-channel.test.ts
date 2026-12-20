import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DM_MESSAGES_EN } from "@/channels/text-format";
import { bookingReference } from "@/domain/booking";
import { callTool, expecting, promptText, say, type ModelCall } from "../helpers/agent";
import { createTestSql, fixtures } from "../helpers/db";
import { createTelegramHarness, newTelegramUser, type TelegramHarness, type TelegramUser } from "../helpers/telegram";

// Tuesday 8 January 2030, 10:00 in Prague (UTC+1).
const NOW = "2030-01-08T09:00:00Z";

let sql: Sql;
let fx: ReturnType<typeof fixtures>;
let serviceId: string;
const slot: Record<string, string> = {};
let tg: TelegramHarness;
let alice: TelegramUser;
let bob: TelegramUser;

beforeAll(() => {
  sql = createTestSql();
  fx = fixtures(sql);
});
afterAll(async () => {
  await sql.end();
});

async function setUp(options: Parameters<typeof createTelegramHarness>[1] = { now: NOW }) {
  tg = createTelegramHarness(sql, options);
}

beforeEach(async () => {
  const providerId = await fx.provider({ displayName: "Eva Physio" });
  serviceId = await fx.service({ name: "Initial Consultation" });
  const add = (key: string, startsAt: string) => fx.slot({ serviceId, providerId, startsAt }).then((id) => (slot[key] = id));
  // Friday 11 January 2030, Prague time.
  await add("fri1300", "2030-01-11T12:00:00Z");
  await add("fri1600", "2030-01-11T15:00:00Z");
  alice = newTelegramUser("Alice");
  bob = newTelegramUser("Bob");
  await setUp();
});
afterEach(async () => {
  expect(tg.llm.remaining()).toBe(0);
  await tg.cleanup([alice, bob]);
  await fx.cleanup();
});

const toolNames = (call: ModelCall) => (call.tools ?? []).map((t) => t.name).sort();
const FRIDAY_SEARCH = () => ({ serviceId, date: "2030-01-11", from: "12:00", to: "17:00" });
const AVAILABILITY_TEXT = "Friday 11 January:\n13:00, 16:00\n\nReply with your preferred time.";

async function bookingsForSlot(slotId: string) {
  return sql<{ id: string; guest_name: string; status: string }[]>`
    select id, guest_name, status from public.bookings where slot_id = ${slotId}
  `;
}

async function eventOutcomes(user: TelegramUser) {
  const rows = await sql<{ outcome: string | null }[]>`
    select outcome from public.channel_events
    where channel = 'telegram' and external_user_id = ${String(user.id)} order by received_at
  `;
  return rows.map((r) => r.outcome);
}

describe("Telegram webhook", () => {
  it("rejects an update without the right secret token before anything runs", async () => {
    const update = tg.privateUpdate(alice, "Hello");
    expect((await tg.deliver(update, null)).status).toBe(401);
    expect((await tg.deliver(update, "wrong-secret-token-wrong-secret-token")).status).toBe(401);
    expect(tg.api.sent).toEqual([]);
    expect(await eventOutcomes(alice)).toEqual([]);
  });

  it("answers a private message through the agent, as plain text", async () => {
    tg.llm.script(
      expecting(
        (call) => {
          expect(promptText(call)).toContain("a private Telegram chat");
          expect(promptText(call)).toContain("reply CONFIRM or CANCEL");
          expect(toolNames(call)).toContain("createBooking");
        },
        say("We offer an **Initial Consultation**."),
      ),
    );
    const { responses, replies } = await tg.dm(alice, "What do you offer?");
    expect(responses[0].status).toBe(200);
    expect(replies).toEqual(["We offer an Initial Consultation."]);
    expect(tg.api.sent[0].parseMode).toBeUndefined();
    expect(await eventOutcomes(alice)).toEqual(["replied"]);
  });

  it("handles a redelivered update and an edited message once", async () => {
    tg.llm.script(say("Hello!"));
    const update = tg.privateUpdate(alice, "Hi", { messageId: 42 });
    await tg.deliver(update);
    await tg.deliver(update);
    // An edit keeps the message id: not a new question.
    await tg.deliver(tg.privateUpdate(alice, "Hi there", { messageId: 42, edited: true }));
    expect(tg.sentTo(alice).map((m) => m.text)).toEqual(["Hello!"]);
  });

  it("ignores groups, even when the bot is mentioned there", async () => {
    await tg.deliver(tg.privateUpdate(alice, "@MotionStudioTestBot any times on Friday?", { chatType: "group" }));
    await tg.deliver(tg.privateUpdate(alice, "/start", { chatType: "supergroup" }));
    expect(tg.api.sent).toEqual([]);
    expect(tg.llm.calls).toHaveLength(0);
  });

  it("only answers allowed users when an allowlist is set", async () => {
    await setUp({ now: NOW, allowedUserIds: [String(alice.id)] });
    tg.llm.script(say("Hello Alice"));
    await tg.dm(alice, "Hi");
    await tg.dm(bob, "Hi");
    expect(tg.sentTo(alice).map((m) => m.text)).toEqual(["Hello Alice"]);
    expect(tg.sentTo(bob)).toEqual([]);
  });
});

describe("Telegram commands", () => {
  it("welcomes on /start, honours /stop, and welcomes back after /stop", async () => {
    expect((await tg.dm(alice, "/start")).replies).toEqual([DM_MESSAGES_EN.welcome]);
    expect((await tg.dm(alice, "/stop")).replies).toEqual([DM_MESSAGES_EN.optedOut]);
    expect((await tg.dm(alice, "Any times on Friday?")).replies).toEqual([]);
    expect((await tg.dm(alice, "/start")).replies).toEqual([DM_MESSAGES_EN.optedIn]);
    expect(await eventOutcomes(alice)).toEqual(["welcome", "opted_out", "ignored_opted_out", "opted_in"]);
    expect(tg.llm.calls).toHaveLength(0);
  });

  it("accepts a /start deep-link payload", async () => {
    expect((await tg.dm(alice, "/start from-website")).replies).toEqual([DM_MESSAGES_EN.welcome]);
  });
});

describe("Telegram booking, in-chat mode", () => {
  async function prepareFridayAt1600(user: TelegramUser = alice) {
    tg.llm.script(callTool("s1", "findAvailableSlots", FRIDAY_SEARCH()), say(AVAILABILITY_TEXT));
    await tg.dm(user, "Do you have appointments on Friday afternoon?");
    tg.llm.script(callTool("b1", "createBooking", { slotId: slot.fri1600, guestName: "John Smith" }));
    return tg.dm(user, "16:00 please, the name is John Smith");
  }

  it("books only after the sender's own CONFIRM", async () => {
    const { replies } = await prepareFridayAt1600();
    expect(replies[0]).toContain("Please confirm:");
    expect(replies[0]).toContain("Guest: John Smith");
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);

    // Another user's CONFIRM does nothing.
    expect((await tg.dm(bob, "CONFIRM")).replies).toEqual([DM_MESSAGES_EN.nothingToConfirm]);
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);

    const confirmed = await tg.dm(alice, "confirm");
    const [booking] = await bookingsForSlot(slot.fri1600);
    expect(booking).toMatchObject({ guest_name: "John Smith", status: "confirmed" });
    expect(confirmed.replies).toEqual([
      `Booking confirmed.\nReference: ${bookingReference(booking.id)}\nFriday 11 January 2030, 16:00.`,
    ]);
    // CONFIRM never reached the model.
    expect(tg.llm.calls).toHaveLength(3);
  });

  it("keeps Telegram and X state apart", async () => {
    await prepareFridayAt1600();
    const rows = await sql<{ channel: string; thread_id: string }[]>`
      select channel, thread_id from public.channel_booking_approvals where external_user_id = ${String(alice.id)}
    `;
    expect(rows).toEqual([{ channel: "telegram", thread_id: `telegram:${alice.id}` }]);
  });
});

describe("Telegram booking, handoff mode", () => {
  beforeEach(async () => {
    await setUp({ now: NOW, bookingMode: "handoff" });
  });

  it("sends a server-built link to the booking form and books nothing", async () => {
    tg.llm.script(
      expecting(
        (call) => {
          expect(toolNames(call)).toEqual(["findAvailableDates", "findAvailableSlots", "listServices", "openBookingForm"]);
          expect(promptText(call)).toContain("call openBookingForm");
          expect(promptText(call)).not.toContain("CONFIRM");
        },
        callTool("s1", "findAvailableSlots", FRIDAY_SEARCH()),
      ),
      say(AVAILABILITY_TEXT),
    );
    await tg.dm(alice, "Friday afternoon?");
    tg.llm.script(callTool("h1", "openBookingForm", { slotId: slot.fri1600 }));
    const { replies } = await tg.dm(alice, "16:00 please");

    expect(replies).toEqual([
      [
        "Initial Consultation",
        "Friday 11 January 2030, 16:00",
        "",
        "Complete your booking in the booking form:",
        `https://studio.example/?slot=${slot.fri1600}#book`,
        "",
        "The time is not held until you finish the form.",
      ].join("\n"),
    ]);
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);
    expect(await eventOutcomes(alice)).toEqual(["replied", "handoff_sent"]);
    // The turn ended at the handoff: the model never saw or wrote the link.
    expect(tg.llm.calls).toHaveLength(3);
    expect(promptText(tg.llm.calls[2])).not.toContain("studio.example");
  });

  it("does not book on CONFIRM in handoff mode", async () => {
    expect((await tg.dm(alice, "CONFIRM")).replies).toEqual([DM_MESSAGES_EN.nothingToConfirm]);
  });
});
