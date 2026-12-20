/**
 * Runs once per server instance at startup. Its only job here: in local
 * development with `TELEGRAM_CHANNEL_MODE=polling`, start fetching Telegram
 * updates (no public webhook URL needed). Deployed Telegram uses the webhook
 * route, and nothing is started for any other mode.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.TELEGRAM_CHANNEL_MODE?.trim().toLowerCase() !== "polling") return;
  const { startTelegramPolling } = await import("./channels/telegram/runtime");
  // Not awaited: server start must not wait for Telegram.
  void startTelegramPolling();
}
