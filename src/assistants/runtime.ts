import "server-only";
import { createMcpHandler, getPublicOrigin } from "mcp-handler";
import { SEARCH_HORIZON_DAYS, STUDIO_TIMEZONE } from "@/ai/config";
import { clientKey, createRateLimiter } from "@/ai/rate-limit";
import { getBookingCapability } from "@/infrastructure/booking-capability";
import { createBookingRequestRepository } from "@/infrastructure/db/booking-request-repository";
import { getSql } from "@/infrastructure/db/client";
import { createBookingRequests, type BookingRequests } from "./booking-requests";
import { MCP_INSTRUCTIONS, MCP_SERVER_INFO, registerBookingTools } from "./mcp-server";

/** The MCP endpoint is on unless explicitly disabled. It runs no model and books nothing by itself. */
export function isMcpEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MCP_SERVER?.trim().toLowerCase() !== "off";
}

const globalForAssistants = globalThis as typeof globalThis & {
  __instantBookingRequests?: BookingRequests;
};

export function getBookingRequests(): BookingRequests {
  globalForAssistants.__instantBookingRequests ??= createBookingRequests({
    repository: createBookingRequestRepository(getSql()),
    capability: getBookingCapability(),
  });
  return globalForAssistants.__instantBookingRequests;
}

// Per client address (in-memory, per instance; see rate-limit.ts).
const mcpLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
const bookingRequestLimiter = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 });

/**
 * Origin used in confirmation links: `PUBLIC_SITE_URL` when set (recommended in
 * production), otherwise the request's public origin.
 */
export function siteOrigin(request: Request, env: Record<string, string | undefined> = process.env): string {
  const configured = env.PUBLIC_SITE_URL?.trim();
  if (configured) return new URL(configured).origin;
  return getPublicOrigin(request);
}

/** Handles one MCP request (stateless Streamable HTTP). */
export async function handleMcpRequest(request: Request): Promise<Response> {
  const key = clientKey(request);
  const wait = mcpLimiter.hit(key);
  if (wait > 0) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(wait / 1000)), "Cache-Control": "no-store" } },
    );
  }
  const handler = createMcpHandler(
    (server) =>
      registerBookingTools(server, {
        capability: getBookingCapability(),
        requests: getBookingRequests(),
        siteOrigin: siteOrigin(request),
        timeZone: STUDIO_TIMEZONE,
        horizonDays: SEARCH_HORIZON_DAYS,
        allowBookingRequest: () => bookingRequestLimiter.hit(key) === 0,
      }),
    { serverInfo: MCP_SERVER_INFO, instructions: MCP_INSTRUCTIONS },
  );
  return handler(request);
}
