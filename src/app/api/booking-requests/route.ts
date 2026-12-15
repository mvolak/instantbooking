import { z } from "zod";
import { getBookingRequests } from "@/assistants/runtime";
import { clientKey, createRateLimiter } from "@/ai/rate-limit";
import { jsonData, jsonError, readJsonBody, respond } from "../_lib/http";

/**
 * POST /api/booking-requests
 * Body: { "action": "view" | "confirm" | "cancel", "token": "<from the link>" }
 *
 * Used by the /booking-request page, where the guest reviews and confirms a
 * booking an AI assistant prepared. The token travels in the URL fragment of
 * the link (never sent to servers or logs) and reaches the server only in this
 * request body. GET never changes anything; confirming needs this POST.
 */
const body = z.object({
  action: z.enum(["view", "confirm", "cancel"]),
  token: z.string().max(100),
});

const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

export async function POST(request: Request) {
  return respond(async () => {
    const wait = limiter.hit(clientKey(request));
    if (wait > 0) {
      return jsonError(429, "RATE_LIMITED", "Too many requests. Please wait a moment.", undefined, {
        "Retry-After": String(Math.ceil(wait / 1000)),
      });
    }
    const parsed = body.safeParse(await readJsonBody(request));
    if (!parsed.success) return jsonError(400, "INVALID_INPUT", "Invalid request");
    const requests = getBookingRequests();
    const { action, token } = parsed.data;

    if (action === "view") {
      const view = await requests.view(token);
      if (view.kind === "not_found") return notFound();
      return jsonData({ ...view, expiresAt: view.expiresAt.toISOString() });
    }
    if (action === "confirm") {
      const outcome = await requests.confirm(token);
      if (outcome.kind === "not_found") return notFound();
      return jsonData(outcome);
    }
    const outcome = await requests.cancel(token);
    if (outcome.kind === "not_found") return notFound();
    return jsonData(outcome);
  });
}

const notFound = () =>
  jsonError(404, "REQUEST_NOT_FOUND", "This booking link is not valid. Ask your assistant for a new one.");
