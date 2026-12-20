/**
 * Telegram channel configuration, read from the server environment only.
 *
 * `TELEGRAM_CHANNEL_MODE` is the safety switch:
 * - `off` (default): the webhook answers 404 and nothing is sent.
 * - `polling`: development only. The server fetches updates from Telegram
 *   with getUpdates (no public URL needed). Polling deletes the bot's webhook,
 *   so use a separate development bot.
 * - `webhook`: deployed. Telegram posts updates to /api/webhooks/telegram;
 *   every request must carry the secret token set with setWebhook.
 *
 * `TELEGRAM_ALLOWED_USER_IDS` (comma-separated numeric ids) limits who the bot
 * answers, e.g. testers on staging. Empty means everyone.
 */

export type TelegramChannelMode = "off" | "polling" | "webhook";

export type TelegramChannelConfig = {
  mode: "polling" | "webhook";
  botToken: string;
  /** Required in webhook mode; checked against x-telegram-bot-api-secret-token. */
  secretToken?: string;
  botUserName: string;
  allowedUserIds: string[];
  /** Overrides https://api.telegram.org (tests only). */
  apiBaseUrl?: string;
};

export type TelegramChannelConfigResult =
  | { ok: true; config: TelegramChannelConfig }
  | { ok: false; mode: TelegramChannelMode; reason: string };

/** Telegram bot tokens look like "123456789:AA…". */
const BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
/** setWebhook secret_token: 1–256 characters of A–Z, a–z, 0–9, _ and -. */
const SECRET_TOKEN = /^[A-Za-z0-9_-]{32,256}$/;
const USER_ID = /^\d{1,20}$/;

export function readTelegramChannelConfig(
  env: Record<string, string | undefined> = process.env,
): TelegramChannelConfigResult {
  const mode = (env.TELEGRAM_CHANNEL_MODE?.trim().toLowerCase() || "off") as TelegramChannelMode;
  if (mode === "off") return { ok: false, mode, reason: "TELEGRAM_CHANNEL_MODE is off" };
  if (mode !== "polling" && mode !== "webhook") {
    return { ok: false, mode: "off", reason: `Unknown TELEGRAM_CHANNEL_MODE "${mode}"` };
  }
  if (mode === "polling" && (env.NODE_ENV === "production" || env.VERCEL)) {
    return { ok: false, mode, reason: "Telegram polling is for local development only; use webhook" };
  }

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  const secretToken = env.TELEGRAM_WEBHOOK_SECRET_TOKEN?.trim() || undefined;
  const botUserName = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
  const allowed = (env.TELEGRAM_ALLOWED_USER_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  const problems: string[] = [];
  if (!BOT_TOKEN.test(botToken)) problems.push("TELEGRAM_BOT_TOKEN (missing or malformed)");
  // Required so mention detection and self-detection never depend on a getMe lookup.
  if (!botUserName) problems.push("TELEGRAM_BOT_USERNAME");
  if (mode === "webhook" && !(secretToken && SECRET_TOKEN.test(secretToken))) {
    problems.push("TELEGRAM_WEBHOOK_SECRET_TOKEN (32–256 characters of A–Z, a–z, 0–9, _ or -)");
  }
  const badIds = allowed.filter((id) => !USER_ID.test(id));
  if (badIds.length > 0) problems.push("TELEGRAM_ALLOWED_USER_IDS (numeric ids, comma-separated)");
  if (problems.length > 0) return { ok: false, mode, reason: `Missing or invalid ${problems.join(", ")}` };

  return {
    ok: true,
    config: {
      mode,
      botToken,
      secretToken,
      botUserName,
      allowedUserIds: allowed,
      apiBaseUrl: env.TELEGRAM_API_BASE_URL?.trim() || undefined,
    },
  };
}
