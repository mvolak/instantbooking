import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "mcp-handler";
import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBookingRequests, hashToken, type BookingRequests } from "@/assistants/booking-requests";
import { MCP_INSTRUCTIONS, MCP_SERVER_INFO, registerBookingTools } from "@/assistants/mcp-server";
import { createBookingCapability, type BookingCapability } from "@/domain/booking";
import { createBookingRepository } from "@/infrastructure/db/booking-repository";
import { createBookingRequestRepository } from "@/infrastructure/db/booking-request-repository";
import { createTestSql, fixtures, newKey } from "../helpers/db";

const SITE = "https://studio.test";
let sql: Sql;
let fx: ReturnType<typeof fixtures>;
let serviceId: string;
const slot: Record<string, string> = {};
let clock: { now: Date };
let capability: BookingCapability;
let requests: BookingRequests;
let allowRequests: boolean;
let client: Client;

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
  // Friday 11 January 2030, Prague time.
  slot.fri1300 = await fx.slot({ serviceId, providerId, startsAt: "2030-01-11T12:00:00Z" });
  slot.fri1600 = await fx.slot({ serviceId, providerId, startsAt: "2030-01-11T15:00:00Z" });
  clock = { now: new Date("2030-01-08T09:00:00Z") };
  const now = () => clock.now;
  capability = createBookingCapability({ repository: createBookingRepository(sql), now });
  requests = createBookingRequests({ repository: createBookingRequestRepository(sql), capability, now });
  allowRequests = true;

  const handler = createMcpHandler(
    (server) =>
      registerBookingTools(server, {
        capability,
        requests,
        siteOrigin: SITE,
        timeZone: "Europe/Prague",
        horizonDays: 31,
        now,
        allowBookingRequest: () => allowRequests,
      }),
    { serverInfo: MCP_SERVER_INFO, instructions: MCP_INSTRUCTIONS },
  );
  client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SITE}/api/mcp`), {
      fetch: (input, init) => handler(new Request(input, init)),
    }),
  );
});
afterEach(async () => {
  await client.close();
  await fx.cleanup();
});

type Structured = Record<string, unknown>;
async function callTool(name: string, args: Record<string, unknown> = {}): Promise<Structured> {
  const result = await client.callTool({ name, arguments: args });
  return { ...(result.structuredContent as Structured), isError: result.isError ?? false };
}
async function prepare(slotId = slot.fri1600, guestName = "John Smith") {
  const out = await callTool("request_booking", { slotId, guestName });
  const url = new URL(out.confirmationUrl as string);
  return { out, token: url.hash.slice(1), requestId: out.requestId as string };
}
const bookingCount = async (slotId: string) =>
  Number((await sql`select count(*)::int as n from public.bookings where slot_id = ${slotId}`)[0].n);

describe("MCP server", () => {
  it("lists the booking tools with honest annotations and server instructions", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "check_booking_request",
      "find_available_dates",
      "find_available_slots",
      "list_services",
      "request_booking",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(tool.name !== "request_booking");
    }
    expect(client.getInstructions()).toContain("Do not open or submit the link yourself");
  });

  it("answers services and availability from the database, with the studio's today", async () => {
    const services = await callTool("list_services");
    expect(services).toMatchObject({ today: "2030-01-08", timeZone: "Europe/Prague" });
    expect(services.services).toEqual(
      expect.arrayContaining([expect.objectContaining({ serviceId, name: "Initial Consultation" })]),
    );
    const slots = await callTool("find_available_slots", { serviceId, date: "2030-01-11", from: "12:00" });
    expect((slots.slots as { startTime: string }[]).map((s) => s.startTime)).toEqual(["13:00", "16:00"]);
  });

  it("rejects invalid input and past dates without touching bookings", async () => {
    const past = await callTool("find_available_slots", { serviceId, date: "2030-01-01" });
    expect(past).toMatchObject({ status: "invalid_date", isError: true });
    await expect(client.callTool({ name: "request_booking", arguments: { slotId: "nope", guestName: "X" } })).resolves
      .toMatchObject({ isError: true });
  });
});

describe("Booking requests", () => {
  it("request_booking prepares without booking and returns a link with the token only in the fragment", async () => {
    const { out, token } = await prepare();
    expect(out).toMatchObject({
      status: "awaiting_guest_confirmation",
      booking: { dateLabel: "Friday 11 January 2030", startTime: "16:00", guestName: "John Smith" },
    });
    const url = new URL(out.confirmationUrl as string);
    expect(`${url.origin}${url.pathname}${url.search}`).toBe(`${SITE}/booking-request`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await bookingCount(slot.fri1600)).toBe(0);
    // Stored only as a hash.
    const [row] = await sql`select token_hash from public.booking_requests where id = ${out.requestId as string}`;
    expect(Buffer.compare(row.token_hash, hashToken(token))).toBe(0);
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it("the guest's confirmation books exactly once, and the assistant then sees the reference", async () => {
    const { token, requestId } = await prepare();
    expect(await callTool("check_booking_request", { requestId })).toMatchObject({
      status: "awaiting_guest_confirmation",
    });
    const [first, second] = await Promise.all([requests.confirm(token), requests.confirm(token)]);
    const confirmed = [first, second].filter((o) => o.kind === "confirmed");
    expect(confirmed.length).toBeGreaterThanOrEqual(1);
    expect([first, second].every((o) => o.kind === "confirmed" || o.kind === "processing")).toBe(true);
    expect(await requests.confirm(token)).toMatchObject({ kind: "confirmed" }); // reload / double click
    expect(await bookingCount(slot.fri1600)).toBe(1);

    const status = await callTool("check_booking_request", { requestId });
    expect(status).toMatchObject({ status: "confirmed", booking: { startTime: "16:00" } });
    expect(status.reference).toMatch(/^[A-Z0-9]{8}$/);
    // The assistant never sees the guest name or any management token here.
    expect(JSON.stringify(status)).not.toMatch(/John|token/i);
  });

  it("viewing (GET-like) never books; a wrong or malformed token reveals nothing", async () => {
    const { token } = await prepare();
    expect(await requests.view(token)).toMatchObject({ kind: "found", status: "pending", guestName: "John Smith" });
    expect(await bookingCount(slot.fri1600)).toBe(0);
    expect(await requests.view("A".repeat(43))).toEqual({ kind: "not_found" });
    expect(await requests.confirm("short")).toEqual({ kind: "not_found" });
    expect(await callTool("check_booking_request", { requestId: "not-a-uuid" })).toMatchObject({ isError: true });
  });

  it("expires after 15 minutes", async () => {
    const { token, requestId } = await prepare();
    clock.now = new Date(clock.now.getTime() + 15 * 60_000 + 1);
    expect(await requests.confirm(token)).toEqual({ kind: "expired" });
    expect(await bookingCount(slot.fri1600)).toBe(0);
    expect(await callTool("check_booking_request", { requestId })).toMatchObject({ status: "expired" });
  });

  it("cancel discards the request; it cannot be confirmed afterwards", async () => {
    const { token, requestId } = await prepare();
    expect(await requests.cancel(token)).toEqual({ kind: "cancelled" });
    expect(await requests.confirm(token)).toEqual({ kind: "cancelled" });
    expect(await callTool("check_booking_request", { requestId })).toMatchObject({ status: "cancelled" });
    expect(await bookingCount(slot.fri1600)).toBe(0);
  });

  it("a pending request does not hold the slot; if someone else books first, confirming fails cleanly", async () => {
    const { token, requestId } = await prepare();
    await capability.createBooking(slot.fri1600, "Someone Else", newKey());
    expect(await requests.confirm(token)).toEqual({ kind: "slot_unavailable" });
    expect(await callTool("check_booking_request", { requestId })).toMatchObject({ status: "slot_unavailable" });
    expect(await bookingCount(slot.fri1600)).toBe(1);
  });

  it("refuses to prepare a slot that is taken, unknown, or with an invalid name", async () => {
    await capability.createBooking(slot.fri1300, "Someone Else", newKey());
    expect(await callTool("request_booking", { slotId: slot.fri1300, guestName: "John" })).toMatchObject({
      status: "slot_unavailable",
      isError: true,
    });
    expect(
      await callTool("request_booking", { slotId: "00000000-0000-4000-8000-000000000000", guestName: "John" }),
    ).toMatchObject({ status: "slot_not_found", isError: true });
    const count = Number((await sql`select count(*)::int as n from public.booking_requests where slot_id = ${slot.fri1300}`)[0].n);
    expect(count).toBe(0);
  });

  it("is rate limited per client", async () => {
    allowRequests = false;
    expect(await callTool("request_booking", { slotId: slot.fri1600, guestName: "John" })).toMatchObject({
      status: "rate_limited",
      isError: true,
    });
  });

  it("two requests for the same slot: only the first confirmation books", async () => {
    const a = await prepare(slot.fri1600, "Alice");
    const b = await prepare(slot.fri1600, "Bob");
    expect(await requests.confirm(a.token)).toMatchObject({ kind: "confirmed", guestName: "Alice" });
    expect(await requests.confirm(b.token)).toEqual({ kind: "slot_unavailable" });
    expect(await bookingCount(slot.fri1600)).toBe(1);
  });
});
