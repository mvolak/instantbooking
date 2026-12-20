/**
 * Registers, inspects or removes the Telegram webhook of the bot in
 * TELEGRAM_BOT_TOKEN. Reads the token and secret from the environment (e.g.
 * .env.local) so they never appear on the command line or in shell history,
 * and never prints them.
 *
 *   npm run telegram:webhook -- info
 *   npm run telegram:webhook -- set https://your-site.example
 *   npm run telegram:webhook -- delete
 *
 * `set` points Telegram at <origin>/api/webhooks/telegram with
 * TELEGRAM_WEBHOOK_SECRET_TOKEN and only the update types the bot handles.
 */

const [command, origin] = process.argv.slice(2);
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
if (!token) fail("TELEGRAM_BOT_TOKEN is not set (put it in .env.local).");

async function call(method: string, body?: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const json = (await response.json()) as { ok: boolean; result?: unknown; description?: string };
  if (!json.ok) fail(`${method} failed: ${json.description ?? response.status}`);
  return json.result;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const me = (await call("getMe")) as { username: string };
console.log(`Bot: @${me.username}`);

switch (command) {
  case "info": {
    const info = (await call("getWebhookInfo")) as Record<string, unknown>;
    console.log({
      url: info.url || "(none: polling or not set)",
      pending_update_count: info.pending_update_count,
      last_error_date: info.last_error_date ? new Date(Number(info.last_error_date) * 1000).toISOString() : undefined,
      last_error_message: info.last_error_message,
      allowed_updates: info.allowed_updates,
    });
    break;
  }
  case "set": {
    if (!origin) fail("Usage: set https://your-site.example");
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN?.trim();
    if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) {
      fail("TELEGRAM_WEBHOOK_SECRET_TOKEN must be 32–256 characters of A–Z, a–z, 0–9, _ or -.");
    }
    const url = new URL("/api/webhooks/telegram", origin);
    if (url.protocol !== "https:") fail("Telegram only delivers webhooks over HTTPS.");
    await call("setWebhook", {
      url: url.toString(),
      secret_token: secret,
      allowed_updates: ["message", "edited_message"],
      drop_pending_updates: true,
    });
    console.log(`Webhook set: ${url}`);
    break;
  }
  case "delete":
    await call("deleteWebhook", { drop_pending_updates: true });
    console.log("Webhook deleted.");
    break;
  default:
    fail("Usage: telegram:webhook -- info | set <https-origin> | delete");
}
