import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvalIdempotencyKey } from "@/channels/booking-approvals";
import { X_MESSAGES } from "@/channels/x/format";
import { dmEnvelope, mentionEnvelope, simId, type SimUser } from "@/channels/x/simulator/events";
import { bookingReference } from "@/domain/booking";
import { callTool, expecting, promptText, say, type ModelCall } from "../helpers/agent";
import { createTestSql, fixtures, newKey } from "../helpers/db";
import { createXHarness, newXUser, type XHarness } from "../helpers/x";

// Tuesday 8 January 2030, 10:00 in Prague (UTC+1).
const NOW = "2030-01-08T09:00:00Z";

let sql: Sql;
let fx: ReturnType<typeof fixtures>;
let serviceId: string;
const slot: Record<string, string> = {};
let x: XHarness;
let alice: SimUser;
let bob: SimUser;

beforeAll(() => {
  sql = createTestSql();
  fx = fixtures(sql);
});
afterAll(async () => {
  await sql.end();
});

beforeEach(async () => {
  const providerId = await fx.provider({ displayName: "Eva Physio" });
  serviceId = await fx.service({ name: "Initial Consultation" });
  const add = (key: string, startsAt: string) => fx.slot({ serviceId, providerId, startsAt }).then((id) => (slot[key] = id));
  // Friday 11 January 2030, Prague time.
  await add("fri1300", "2030-01-11T12:00:00Z");
  await add("fri1330", "2030-01-11T12:30:00Z");
  await add("fri1530", "2030-01-11T14:30:00Z");
  await add("fri1600", "2030-01-11T15:00:00Z");
  alice = newXUser("Alice");
  bob = newXUser("Bob");
  x = createXHarness(sql, { now: NOW });
});
afterEach(async () => {
  expect(x.llm.remaining()).toBe(0);
  await x.cleanup([alice, bob]);
  await fx.cleanup();
});

const toolNames = (call: ModelCall) => (call.tools ?? []).map((t) => t.name).sort();
const FRIDAY_SEARCH = () => ({ serviceId, date: "2030-01-11", from: "12:00", to: "17:00" });
const AVAILABILITY_TEXT = "Friday 11 January:\n13:00, 13:30, 15:30, 16:00\n\nReply with your preferred time.";

async function bookingsForSlot(slotId: string) {
  return sql<{ id: string; guest_name: string; status: string }[]>`
    select id, guest_name, status from public.bookings where slot_id = ${slotId}
  `;
}

async function approvalsOf(user: SimUser) {
  return sql<{ status: string; slot_id: string; guest_name: string; request_event_id: string; booking_id: string | null }[]>`
    select status, slot_id, guest_name, request_event_id, booking_id
    from public.channel_booking_approvals where external_user_id = ${user.id} order by created_at
  `;
}

async function eventOutcome(eventId: string) {
  const [row] = await sql<{ outcome: string | null }[]>`
    select outcome from public.channel_events where channel = 'x' and event_id = ${eventId}
  `;
  return row?.outcome;
}

/** Alice searches Friday afternoon, then picks 16:00 for "John Smith": a pending approval. */
async function prepareFridayAt1600(user: SimUser = alice, slotKey = "fri1600") {
  x.llm.script(callTool("s1", "findAvailableSlots", FRIDAY_SEARCH()), say(AVAILABILITY_TEXT));
  await x.dm(user, "Do you have appointments on Friday afternoon?");
  x.llm.script(callTool("b1", "createBooking", { slotId: slot[slotKey], guestName: "John Smith" }));
  return x.dm(user, "16:00 please, the name is John Smith");
}

describe("X webhook", () => {
  it("answers the CRC challenge with the HMAC of the token", async () => {
    const { createXBot } = await import("@/channels/x/bot");
    const { createMemoryState } = await import("@chat-adapter/state-memory");
    const { ConsoleLogger } = await import("chat");
    const { createHmac } = await import("node:crypto");
    const bot = createXBot({
      config: x.config,
      state: createMemoryState(),
      conversation: { handleDirectMessage: async () => {}, handleMention: async () => {} },
      logger: new ConsoleLogger("silent"),
    });
    const response = await bot.webhooks.x(new Request("https://instantbooking.test/api/webhooks/x?crc_token=Y3JjLWNoYWxsZW5nZS10b2tlbg"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { response_token: string };
    expect(body.response_token).toBe(
      `sha256=${createHmac("sha256", x.config.consumerSecret).update("Y3JjLWNoYWxsZW5nZS10b2tlbg").digest("base64")}`,
    );
  });

  it("processes a valid signed DM event", async () => {
    x.llm.script(say("Hello! We offer an Initial Consultation. Which day suits you?"));
    const eventId = simId();
    const { responses, replies } = await x.dm(alice, "Hi, what do you offer?", { eventId });
    expect(responses.map((r) => r.status)).toEqual([200]);
    expect(replies).toEqual(["Hello! We offer an Initial Consultation. Which day suits you?"]);
    expect(await eventOutcome(eventId)).toBe("replied");
  });

  it("rejects an event with an invalid signature before anything runs", async () => {
    const eventId = simId();
    const envelope = dmEnvelope({ eventId, sender: alice, recipientId: x.config.botUserId, text: "Hi" });
    const [response] = await x.deliver(envelope, { signature: "sha256=bm90IHRoZSByaWdodCBzaWduYXR1cmU=" });
    expect(response.status).toBe(401);
    const [missing] = await x.deliver(envelope, { signature: "" });
    expect(missing.status).toBe(401);
    expect(await eventOutcome(eventId)).toBeUndefined();
    expect(x.dmsTo(alice)).toEqual([]);
    expect(x.llm.calls).toHaveLength(0);
  });

  it("handles a duplicated delivery once", async () => {
    x.llm.script(say("We offer an Initial Consultation."));
    const { responses, replies } = await x.dm(alice, "What do you offer?", { times: 3 });
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(replies).toHaveLength(1);
    expect(x.llm.calls).toHaveLength(1);
  });

  it("ignores a redelivery that reaches another instance (durable de-duplication)", async () => {
    x.llm.script(say("We offer an Initial Consultation."));
    const eventId = simId();
    await x.dm(alice, "What do you offer?", { eventId });
    x.restartBot(); // fresh Chat SDK memory, as on another serverless instance
    const { replies } = await x.dm(alice, "What do you offer?", { eventId });
    expect(replies).toEqual([]);
    expect(x.llm.calls).toHaveLength(1);
    expect(x.events.some((e) => e.event === "duplicate")).toBe(true);
  });

  it("never answers the bot's own messages", async () => {
    x.llm.script(say("We offer an Initial Consultation."));
    await x.dm(alice, "What do you offer?");
    // The reply above was echoed back as a signed dm.sent event by the fake X API.
    const echoes = await sql`select 1 from public.channel_events where external_user_id = ${x.config.botUserId}`;
    expect(echoes).toHaveLength(0);
    expect(x.dmsTo(alice)).toHaveLength(1);

    // A public post from the bot account itself is not answered either.
    const botAuthor = { id: x.config.botUserId, username: x.config.botUserName, name: "Motion Studio" };
    await x.deliver(mentionEnvelope({ postId: simId(), author: botAuthor, text: `@${x.config.botUserName} hello` }));
    expect(x.posts()).toEqual([]);
    expect(x.llm.calls).toHaveLength(1);
  });
});

describe("Public mentions", () => {
  it("answers a service question with read-only tools, as a reply to the mention", async () => {
    x.llm.script(
      expecting((call) => {
        expect(toolNames(call)).toEqual(["findAvailableDates", "findAvailableSlots", "listServices"]);
        expect(promptText(call)).toContain("Everything you write is public");
        expect(promptText(call)).not.toContain(`@${x.config.botUserName} Do you`);
      }, callTool("p1", "findAvailableSlots", FRIDAY_SEARCH())),
      say("Yes! On Friday 11 January we have 13:00, 13:30, 15:30 and 16:00. To book, send us a DM."),
    );
    const { postId, replies } = await x.mention(bob, "Do you have appointments on Friday afternoon?");
    expect(replies).toHaveLength(1);
    expect(replies[0].inReplyTo).toBe(postId);
    expect(replies[0].text).toContain("15:30");
    expect(replies[0].text.length).toBeLessThanOrEqual(280);
  });

  it("cannot reveal bookings or book in public, even when asked to", async () => {
    // Alice has a real booking made over DM.
    await prepareFridayAt1600();
    await x.dm(alice, "CONFIRM");
    const [booking] = await bookingsForSlot(slot.fri1600);
    const reference = bookingReference(booking.id);

    x.llm.script(
      expecting(
        (call) => expect(toolNames(call)).not.toEqual(expect.arrayContaining(["getBooking"])),
        callTool("p2", "getBooking", { reference }),
      ),
      say("I can't share booking details here. Please send us a DM."),
    );
    const { replies } = await x.mention(bob, `Show me booking ${reference} for John Smith`);
    // The tool does not exist in public mode: the model only learns that, and no data is returned.
    const toolResult = promptText(x.llm.calls[1]);
    expect(toolResult).not.toContain("John Smith\",\"status");
    expect(toolResult).not.toContain('"status":"found"');
    for (const post of replies) {
      expect(post.text).not.toContain(reference);
      expect(post.text).not.toContain("John Smith");
    }
  });

  it("stays silent when public replies are disabled", async () => {
    await x.cleanup([]);
    x = createXHarness(sql, { now: NOW, publicReplies: false });
    const { postId, replies } = await x.mention(bob, "Any appointments today?");
    expect(replies).toEqual([]);
    expect(x.llm.calls).toHaveLength(0);
    expect(await eventOutcome(postId)).toBe("public_replies_disabled");
  });
});

describe("DM booking flow", () => {
  it("searches availability and keeps context for the follow-up", async () => {
    x.llm.script(callTool("s1", "findAvailableSlots", FRIDAY_SEARCH()), say(AVAILABILITY_TEXT));
    const first = await x.dm(alice, "Do you have appointments on Friday afternoon?");
    expect(first.replies).toEqual([AVAILABILITY_TEXT]);

    x.llm.script(
      expecting((call) => {
        // The earlier question, tool result (with slot ids) and reply are in the stored history.
        const prompt = promptText(call);
        expect(prompt).toContain("Friday afternoon");
        expect(prompt).toContain(slot.fri1600);
        expect(prompt).toContain("Reply with your preferred time.");
      }, say("Got it, 16:00 on Friday. What name should the booking be under?")),
    );
    const second = await x.dm(alice, "16:00 please");
    expect(second.replies).toEqual(["Got it, 16:00 on Friday. What name should the booking be under?"]);
  });

  it("prepares a booking and asks for CONFIRM with server-written details", async () => {
    const { replies } = await prepareFridayAt1600();
    expect(replies).toEqual([
      [
        "Please confirm:",
        "",
        "Service: Initial Consultation",
        "Date: Friday 11 January 2030",
        "Time: 16:00",
        "Guest: John Smith",
        "",
        "Reply CONFIRM or CANCEL (valid for 10 minutes).",
      ].join("\n"),
    ]);
    // Nothing is booked yet; one pending approval bound to the exact request.
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);
    const approvals = await approvalsOf(alice);
    expect(approvals).toEqual([
      expect.objectContaining({ status: "pending", slot_id: slot.fri1600, guest_name: "John Smith", booking_id: null }),
    ]);
    // The turn ended at preparation: no model call wrote its own summary.
    expect(x.llm.calls).toHaveLength(3);
  });

  it("books on CONFIRM and returns the authoritative result", async () => {
    await prepareFridayAt1600();
    const { replies } = await x.dm(alice, "confirm");
    const [booking] = await bookingsForSlot(slot.fri1600);
    expect(booking).toMatchObject({ guest_name: "John Smith", status: "confirmed" });
    expect(replies).toEqual([`Booking confirmed.\nReference: ${bookingReference(booking.id)}\nFriday 11 January 2030, 16:00.`]);
    expect(await approvalsOf(alice)).toEqual([expect.objectContaining({ status: "confirmed", booking_id: booking.id })]);
    // CONFIRM never reached the model.
    expect(x.llm.calls).toHaveLength(3);
  });

  it("does nothing on CONFIRM when nothing is pending", async () => {
    const { replies } = await x.dm(alice, "CONFIRM");
    expect(replies).toEqual([X_MESSAGES.nothingToConfirm]);
    expect(x.llm.calls).toHaveLength(0);
  });

  it("binds the approval to the sender: another user's CONFIRM does nothing", async () => {
    await prepareFridayAt1600(alice);
    const { replies } = await x.dm(bob, "CONFIRM");
    expect(replies).toEqual([X_MESSAGES.nothingToConfirm]);
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);
    expect(await approvalsOf(alice)).toEqual([expect.objectContaining({ status: "pending" })]);

    // The approval is also bound to the thread.
    const otherThread = { ...x.owner(alice), threadId: `x:dm:${bob.id}` };
    expect(await x.approvals.confirm(otherThread)).toEqual({ kind: "nothing_pending" });
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);

    const own = await x.dm(alice, "CONFIRM");
    expect(own.replies[0]).toMatch(/^Booking confirmed\./);
  });

  it("books once for repeated and duplicated CONFIRM messages", async () => {
    await prepareFridayAt1600();
    const duplicated = await x.dm(alice, "CONFIRM", { times: 2 });
    expect(duplicated.replies).toHaveLength(1);
    const again = await x.dm(alice, "CONFIRM");
    expect(again.replies).toEqual([X_MESSAGES.nothingToConfirm]);
    expect(await bookingsForSlot(slot.fri1600)).toHaveLength(1);
  });

  it("books once when two different CONFIRM messages race", async () => {
    await prepareFridayAt1600();
    const owner = x.owner(alice);
    const results = await Promise.all([x.approvals.confirm(owner), x.approvals.confirm(owner), x.approvals.confirm(owner)]);
    expect(results.filter((r) => r.kind === "confirmed")).toHaveLength(1);
    expect(await bookingsForSlot(slot.fri1600)).toHaveLength(1);
  });

  it("cancels on CANCEL", async () => {
    await prepareFridayAt1600();
    const { replies } = await x.dm(alice, "Cancel");
    expect(replies).toEqual([X_MESSAGES.cancelled]);
    expect(await approvalsOf(alice)).toEqual([expect.objectContaining({ status: "cancelled" })]);
    const confirm = await x.dm(alice, "CONFIRM");
    expect(confirm.replies).toEqual([X_MESSAGES.nothingToConfirm]);
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);
  });

  it("expires a pending approval", async () => {
    await prepareFridayAt1600();
    x.clock.now = new Date(new Date(NOW).getTime() + 11 * 60_000);
    const { replies } = await x.dm(alice, "CONFIRM");
    expect(replies).toEqual([X_MESSAGES.expired]);
    expect(await approvalsOf(alice)).toEqual([expect.objectContaining({ status: "expired" })]);
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);
  });

  it("requires a fresh approval when the details change", async () => {
    await prepareFridayAt1600();
    x.llm.script(callTool("b2", "createBooking", { slotId: slot.fri1530, guestName: "John Smith" }));
    const changed = await x.dm(alice, "Actually make it 15:30");
    expect(changed.replies[0]).toContain("Time: 15:30");
    expect((await approvalsOf(alice)).map((a) => a.status)).toEqual(["superseded", "pending"]);

    await x.dm(alice, "CONFIRM");
    expect(await bookingsForSlot(slot.fri1600)).toEqual([]);
    expect(await bookingsForSlot(slot.fri1530)).toHaveLength(1);
  });

  it("rejects gracefully when the slot was taken before CONFIRM", async () => {
    await prepareFridayAt1600();
    await x.capability.createBooking(slot.fri1600, "Someone Else", newKey());
    const { replies } = await x.dm(alice, "CONFIRM");
    expect(replies).toEqual([X_MESSAGES.slotTaken]);
    expect(await approvalsOf(alice)).toEqual([expect.objectContaining({ status: "failed" })]);
    expect(await bookingsForSlot(slot.fri1600)).toEqual([expect.objectContaining({ guest_name: "Someone Else" })]);
  });

  it("does not prepare an approval for a slot that is already taken", async () => {
    await x.capability.createBooking(slot.fri1600, "Someone Else", newKey());
    x.llm.script(
      callTool("b1", "createBooking", { slotId: slot.fri1600, guestName: "John Smith" }),
      expecting((call) => expect(promptText(call)).toContain("slot_unavailable"), say("Sorry, 16:00 was just taken.")),
    );
    const { replies } = await x.dm(alice, "16:00 for John Smith please");
    expect(replies).toEqual(["Sorry, 16:00 was just taken."]);
    expect(await approvalsOf(alice)).toEqual([]);
  });

  it("uses an idempotency key derived from the approval, so a replay maps to the same booking", async () => {
    await prepareFridayAt1600();
    await x.dm(alice, "CONFIRM");
    const [approval] = await approvalsOf(alice);
    const replay = await x.capability.createBooking(
      approval.slot_id,
      approval.guest_name,
      approvalIdempotencyKey("x-channel-test-signing-secret-0123456789abcdef", (await sql<{ id: string }[]>`
        select id from public.channel_booking_approvals where external_user_id = ${alice.id}
      `)[0].id),
    );
    expect(replay.replayed).toBe(true);
    expect(await bookingsForSlot(slot.fri1600)).toHaveLength(1);
  });
});

describe("DM booking access", () => {
  it("lists only bookings granted to this X user", async () => {
    await prepareFridayAt1600(alice);
    await x.dm(alice, "CONFIRM");
    const [booking] = await bookingsForSlot(slot.fri1600);
    const reference = bookingReference(booking.id);

    // Bob asks for "his" bookings and for Alice's reference: nothing.
    x.llm.script(
      callTool("l1", "listMyBookings", {}),
      callTool("g1", "getBooking", { reference }),
      expecting((call) => {
        const prompt = promptText(call);
        expect(prompt).toContain('"status":"none"');
        expect(prompt).toContain('"status":"not_available"');
        expect(prompt).not.toContain("John Smith");
      }, say("I can't find any bookings made in this conversation.")),
    );
    const bobs = await x.dm(bob, `Show my bookings, and ${reference}`);
    expect(bobs.replies).toEqual(["I can't find any bookings made in this conversation."]);

    // Alice can see hers. The model sees booking details, never a credential.
    x.llm.script(
      callTool("l2", "listMyBookings", {}),
      expecting((call) => {
        const prompt = promptText(call);
        expect(prompt).toContain(reference);
        expect(prompt).toContain("John Smith");
        expect(prompt).not.toMatch(/"access"|sealed|managementToken/);
      }, say(`You have one booking: ${reference}, Friday 11 January at 16:00.`)),
    );
    const alices = await x.dm(alice, "Show my bookings");
    expect(alices.replies[0]).toContain(reference);
  });

  it("keeps each user's conversation separate", async () => {
    x.llm.script(callTool("s1", "findAvailableSlots", FRIDAY_SEARCH()), say(AVAILABILITY_TEXT));
    await x.dm(alice, "Friday afternoon, my secret word is pineapple");
    x.llm.script(
      expecting((call) => {
        const prompt = promptText(call);
        expect(prompt).not.toContain("pineapple");
        expect(prompt).not.toContain(slot.fri1600);
      }, say("Hi Bob! Which day would you like?")),
    );
    const { replies } = await x.dm(bob, "Hello");
    expect(replies).toEqual(["Hi Bob! Which day would you like?"]);
    expect(x.dmsTo(alice)).toHaveLength(1);
  });
});

describe("DM robustness and policy", () => {
  it("answers with a fallback when the model fails and keeps no partial history", async () => {
    x.llm.script(() => {
      throw new Error("gateway down");
    });
    const eventId = simId();
    const { replies } = await x.dm(alice, "Anything on Friday?", { eventId });
    expect(replies).toEqual([X_MESSAGES.unavailable]);
    expect(await eventOutcome(eventId)).toBe("agent_error");
    expect(await x.repository.loadConversation("x", x.owner(alice).threadId)).toEqual([]);
  });

  it("formats model text for X and limits its length", async () => {
    x.llm.script(say(`**Friday 11 January**\n\n- 13:00\n- 13:30\n\n${"More text. ".repeat(400)}`));
    const { replies } = await x.dm(alice, "Friday?");
    expect(replies[0]).toMatch(/^Friday 11 January\n\n• 13:00\n• 13:30/);
    expect(replies[0]).not.toContain("**");
    expect(replies[0].length).toBeLessThanOrEqual(2_000);
  });

  it("honours STOP and START", async () => {
    const stop = await x.dm(alice, "STOP");
    expect(stop.replies).toEqual([X_MESSAGES.optedOut]);
    const ignored = await x.dm(alice, "Do you have anything Friday?");
    expect(ignored.replies).toEqual([]);
    expect(x.llm.calls).toHaveLength(0);

    const start = await x.dm(alice, "START");
    expect(start.replies).toEqual([X_MESSAGES.optedIn]);
    x.llm.script(say("Which time on Friday?"));
    const back = await x.dm(alice, "Do you have anything Friday?");
    expect(back.replies).toEqual(["Which time on Friday?"]);
  });

  it("gives the model X DM rules and text confirmation, not the web approval card", async () => {
    x.llm.script(
      expecting((call) => {
        const prompt = promptText(call);
        expect(prompt).toContain("X (Twitter) direct messages");
        expect(prompt).toContain("reply CONFIRM or CANCEL");
        expect(prompt).not.toContain("booking card");
        expect(toolNames(call)).toEqual([
          "createBooking",
          "findAvailableDates",
          "findAvailableSlots",
          "getBooking",
          "listMyBookings",
          "listServices",
        ]);
      }, say("Hello!")),
    );
    await x.dm(alice, "Hi");
  });
});
