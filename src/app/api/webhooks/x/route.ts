import { after } from "next/server";
import { getXChannel } from "@/channels/x/runtime";

/** X webhook events are small; anything larger is rejected before parsing. */
const MAX_WEBHOOK_BYTES = 256_000;

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/** CRC challenge: X checks this endpoint on registration and hourly. */
export async function GET(request: Request): Promise<Response> {
  const x = getXChannel();
  if (!x) return notFound();
  return x.bot.webhooks.x(request);
}

/**
 * Signed X Activity events (mentions, DMs). The adapter verifies the signature
 * before anything is parsed and answers 200 at once; handlers run after the
 * response so X does not retry slow model turns.
 */
export async function POST(request: Request): Promise<Response> {
  const x = getXChannel();
  if (!x) return notFound();
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_WEBHOOK_BYTES) return new Response("Payload too large", { status: 413 });
  return x.bot.webhooks.x(request, { waitUntil: (task) => after(() => task) });
}
