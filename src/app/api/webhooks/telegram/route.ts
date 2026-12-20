import { after } from "next/server";
import { getTelegramChannel } from "@/channels/telegram/runtime";

/** Telegram updates are small; anything larger is rejected before parsing. */
const MAX_WEBHOOK_BYTES = 256_000;

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * Telegram Bot API updates. The adapter checks the secret token header
 * (x-telegram-bot-api-secret-token, set with setWebhook) before anything is
 * parsed and answers at once; handlers run after the response so Telegram
 * does not retry slow model turns. 404 unless TELEGRAM_CHANNEL_MODE=webhook.
 */
export async function POST(request: Request): Promise<Response> {
  const telegram = getTelegramChannel();
  if (!telegram || telegram.config.mode !== "webhook") return notFound();
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_WEBHOOK_BYTES) return new Response("Payload too large", { status: 413 });
  return telegram.bot.webhooks.telegram(request, { waitUntil: (task) => after(() => task) });
}
