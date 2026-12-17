import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createBookingTools } from "@/ai/booking-tools";
import { localDate, localTime, longDate } from "@/ai/calendar";
import type { BookingCapability } from "@/domain/booking";
import { guestNameSchema, idSchema, isoDateSchema } from "@/schemas/booking";
import { instance } from "@/instance/config";
import { BOOKING_REQUEST_TTL_MS, type BookingRequests } from "./booking-requests";

/**
 * The studio as an MCP server (M5b): any MCP-capable assistant (Claude,
 * ChatGPT, Cursor, …) can look up services and availability and *prepare* a
 * booking. It cannot book by itself: request_booking returns a one-time link,
 * and only the guest's own confirmation on this website makes the booking.
 *
 * No language model runs here. The assistant brings its own; this server only
 * exposes the same booking tools the website chat uses, with the same rules.
 */

export const MCP_SERVER_INFO = { name: `${instance.id}-booking`, version: "1.0.0" };

export const MCP_INSTRUCTIONS = `Booking tools for ${instance.name}, ${instance.description} (${instance.timeZone} time).

- Call list_services first: it also returns today's date in the studio's time zone. Pass exact YYYY-MM-DD dates.
- Use only facts returned by the tools. Never invent times, prices or confirmations.
- To book: the user picks a slot from find_available_slots and gives the guest's name, then call request_booking. It does NOT book. It returns a confirmation link.
- Give the user that link. Only they can confirm, by opening it and pressing Confirm on the studio's website, within ${BOOKING_REQUEST_TTL_MS / 60_000} minutes. Do not open or submit the link yourself.
- Say the appointment is booked only after check_booking_request returns status "confirmed".
- No email, phone or payment is needed. Cancelling or changing an existing booking is not available here.`;

export type McpBookingDeps = {
  capability: BookingCapability;
  requests: BookingRequests;
  /** Origin of this website, for confirmation links (e.g. https://example.com). */
  siteOrigin: string;
  timeZone: string;
  horizonDays: number;
  now?: () => Date;
  /** Called before a request is prepared; returns false when this client is over its limit. */
  allowBookingRequest?: () => boolean;
};

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent: Record<string, unknown>; isError?: boolean };

function result(value: Record<string, unknown>, isError = false): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value, ...(isError ? { isError } : {}) };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Must be a time in HH:MM format" });

export function registerBookingTools(server: McpServer, deps: McpBookingDeps) {
  const now = deps.now ?? (() => new Date());

  // The read tools are the website chat's tools, run as-is (fresh per call, so
  // their per-request call limit applies per MCP call).
  function chatTools() {
    return createBookingTools({
      capability: deps.capability,
      // Only createBooking/getBooking use the secret; they are not exposed here.
      secret: "",
      now,
      timeZone: deps.timeZone,
      horizonDays: deps.horizonDays,
      sessionAccess: [],
    }).tools;
  }
  const exec = { toolCallId: "mcp", messages: [], context: undefined } as never;

  server.registerTool(
    "list_services",
    {
      title: "List services",
      description: `List the bookable services of ${instance.name}, with today's date and time in its time zone.`,
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      const at = now();
      const services = await chatTools().listServices.execute!({}, exec);
      return result({
        studio: `${instance.name}, ${instance.description}`,
        timeZone: deps.timeZone,
        today: localDate(at, deps.timeZone),
        todayLabel: longDate(localDate(at, deps.timeZone)),
        currentTime: localTime(at, deps.timeZone),
        bookingHorizonDays: deps.horizonDays,
        ...services,
      });
    },
  );

  server.registerTool(
    "find_available_dates",
    {
      title: "Find available dates",
      description: "Count free appointments per day for a service, starting today.",
      inputSchema: z.object({
        serviceId: idSchema.describe("serviceId from list_services"),
        days: z.number().int().min(1).max(14).default(14).describe("How many days to check, starting today"),
      }),
      annotations: READ_ONLY,
    },
    async (input) => {
      const output = (await chatTools().findAvailableDates.execute!(input, exec)) as Record<string, unknown>;
      return result(output, output.status !== "ok");
    },
  );

  server.registerTool(
    "find_available_slots",
    {
      title: "Find available times",
      description:
        "Find free appointment times for a service on one date (studio local time). Optionally limit to a time window: morning is before 12:00, afternoon 12:00–17:00, evening after 17:00.",
      inputSchema: z.object({
        serviceId: idSchema.describe("serviceId from list_services"),
        date: isoDateSchema.describe("Date in YYYY-MM-DD (studio time zone)"),
        from: timeSchema.optional().describe("Earliest start time, HH:MM, inclusive"),
        to: timeSchema.optional().describe("Latest start time, HH:MM, exclusive"),
      }),
      annotations: READ_ONLY,
    },
    async (input) => {
      const output = (await chatTools().findAvailableSlots.execute!(input, exec)) as Record<string, unknown>;
      return result(output, output.status !== "ok" && output.status !== "no_availability");
    },
  );

  server.registerTool(
    "request_booking",
    {
      title: "Request a booking",
      description:
        "Prepare a booking of one slot for the guest. Nothing is booked: it returns a link where the guest confirms on the studio's website. Requires a slotId from find_available_slots and the guest's name. Call it only after the user chose the slot and gave the name.",
      inputSchema: z.object({
        slotId: idSchema.describe("slotId from find_available_slots"),
        guestName: guestNameSchema.describe("The guest's name as they gave it"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ slotId, guestName }) => {
      if (deps.allowBookingRequest && !deps.allowBookingRequest()) {
        return result({ status: "rate_limited", message: "Too many booking requests. Try again in a few minutes." }, true);
      }
      const prepared = await deps.requests.prepare("mcp", slotId, guestName);
      if (prepared.kind !== "prepared") return result({ status: prepared.kind, message: prepared.message }, true);
      const minutes = Math.round((prepared.expiresAt.getTime() - now().getTime()) / 60_000);
      return result({
        status: "awaiting_guest_confirmation",
        requestId: prepared.requestId,
        confirmationUrl: `${deps.siteOrigin}/booking-request#${prepared.token}`,
        expiresAt: prepared.expiresAt.toISOString(),
        booking: { ...prepared.review, guestName: prepared.guestName },
        nextStep: `Nothing is booked yet. Give the user the confirmationUrl: they open it and press Confirm themselves within ${minutes} minutes. Do not open it yourself. Then call check_booking_request with the requestId.`,
      });
    },
  );

  server.registerTool(
    "check_booking_request",
    {
      title: "Check a booking request",
      description:
        "Check whether the guest confirmed a request made with request_booking. Returns the booking reference once confirmed.",
      inputSchema: z.object({ requestId: z.string().describe("requestId from request_booking") }),
      annotations: READ_ONLY,
    },
    async ({ requestId }) => {
      const status = await deps.requests.status(requestId);
      if (status.kind === "not_found") return result({ status: "not_found", message: "No such booking request." }, true);
      return result({
        status: status.status,
        booking: status.review,
        ...(status.reference ? { reference: status.reference } : {}),
        expiresAt: status.expiresAt.toISOString(),
      });
    },
  );
}
