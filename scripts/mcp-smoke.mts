/**
 * Smoke test of the MCP endpoint, used the way an assistant would use it:
 *
 *   node scripts/mcp-smoke.mts [http://localhost:3000]
 *
 * Lists the tools, finds the next free slot and prepares a booking request.
 * Nothing is booked: open the printed confirmationUrl to confirm or cancel.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const base = process.argv[2] ?? "http://localhost:3000";
const client = new Client({ name: "mcp-smoke", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`)));
const call = async (name: string, args: Json = {}): Promise<Json> =>
  (await client.callTool({ name, arguments: args })).structuredContent as Json;

console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));
const services = await call("list_services");
console.log("today:", services.today, "| services:", services.services.map((s: Json) => s.name).join(", "));
const serviceId = services.services[0].serviceId;
const dates = await call("find_available_dates", { serviceId, days: 14 });
const day = dates.days.find((d: Json) => d.availableSlots > 0);
if (!day) throw new Error("No availability in the next 14 days (npm run db:seed:demo).");
const slots = await call("find_available_slots", { serviceId, date: day.date });
console.log(`${day.dateLabel}:`, slots.slots.map((s: Json) => s.startTime).join(", "));
const pick = slots.slots.at(-1);
const request = await call("request_booking", { slotId: pick.slotId, guestName: "MCP Test Guest" });
console.log("request:", request.status, request.booking.dateLabel, request.booking.startTime);
console.log("confirmationUrl:", request.confirmationUrl);
console.log("requestId:", request.requestId);
console.log("check:", (await call("check_booking_request", { requestId: request.requestId })).status);
await client.close();
