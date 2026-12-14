/**
 * X channel configuration, read from the server environment only.
 *
 * `X_CHANNEL_MODE` is the safety switch:
 * - `off` (default): the webhook answers 404 and nothing is sent.
 * - `simulator`: development only. Fixed simulator credentials; the adapter
 *   talks to the local fake X API instead of api.x.com.
 * - `live`: real X credentials. Only enable after X has approved automated
 *   AI replies for the bot account (X Automation Rules, April 2026).
 *
 * Public mention replies need `X_PUBLIC_REPLIES=on` in addition.
 */

export type XChannelMode = "off" | "simulator" | "live";

export type XChannelConfig = {
  mode: "simulator" | "live";
  publicReplies: boolean;
  consumerSecret: string;
  userAccessToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  encryptionKey?: string;
  botUserId: string;
  botUserName: string;
  apiBaseUrl?: string;
};

export type XChannelConfigResult =
  | { ok: true; config: XChannelConfig }
  | { ok: false; mode: XChannelMode; reason: string };

/** Identity and secret of the simulated bot. Not secrets: development only. */
export const X_SIMULATOR = {
  consumerSecret: "x-simulator-consumer-secret-not-for-production",
  userAccessToken: "x-simulator-access-token",
  botUserId: "9000000000000000001",
  // X handles are at most 15 characters.
  botUserName: "MotionStudioBot",
} as const;

export function readXChannelConfig(env: Record<string, string | undefined> = process.env): XChannelConfigResult {
  const mode = (env.X_CHANNEL_MODE?.trim().toLowerCase() || "off") as XChannelMode;
  const publicReplies = env.X_PUBLIC_REPLIES?.trim().toLowerCase() === "on";

  if (mode === "off") return { ok: false, mode, reason: "X_CHANNEL_MODE is off" };

  if (mode === "simulator") {
    if (env.NODE_ENV === "production" || env.VERCEL_ENV === "production") {
      return { ok: false, mode, reason: "The X simulator is not available in production" };
    }
    return {
      ok: true,
      config: {
        mode,
        publicReplies,
        consumerSecret: X_SIMULATOR.consumerSecret,
        userAccessToken: X_SIMULATOR.userAccessToken,
        botUserId: X_SIMULATOR.botUserId,
        botUserName: X_SIMULATOR.botUserName,
        apiBaseUrl: env.X_SIMULATOR_API_BASE_URL?.trim() || `http://localhost:${env.PORT || 3000}/api/dev/x-sim/api`,
      },
    };
  }

  if (mode !== "live") return { ok: false, mode: "off", reason: `Unknown X_CHANNEL_MODE "${mode}"` };

  const missing: string[] = [];
  if (!env.X_CONSUMER_SECRET) missing.push("X_CONSUMER_SECRET");
  if (!env.X_USER_ACCESS_TOKEN && !(env.X_CLIENT_ID && env.X_REFRESH_TOKEN)) {
    missing.push("X_USER_ACCESS_TOKEN (or X_CLIENT_ID + X_REFRESH_TOKEN)");
  }
  // Both are required so self-detection and mentions never depend on a lookup.
  if (!env.X_USER_ID) missing.push("X_USER_ID");
  if (!env.X_USERNAME) missing.push("X_USERNAME");
  if (missing.length > 0) return { ok: false, mode, reason: `Missing ${missing.join(", ")}` };

  return {
    ok: true,
    config: {
      mode,
      publicReplies,
      consumerSecret: env.X_CONSUMER_SECRET!,
      userAccessToken: env.X_USER_ACCESS_TOKEN || undefined,
      clientId: env.X_CLIENT_ID || undefined,
      clientSecret: env.X_CLIENT_SECRET || undefined,
      refreshToken: env.X_REFRESH_TOKEN || undefined,
      encryptionKey: env.X_ENCRYPTION_KEY || undefined,
      botUserId: env.X_USER_ID!,
      botUserName: env.X_USERNAME!.replace(/^@/, ""),
      apiBaseUrl: env.X_API_BASE_URL || undefined,
    },
  };
}
