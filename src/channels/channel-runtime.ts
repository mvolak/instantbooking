import "server-only";
import { createPostgresState } from "@chat-adapter/state-pg";
import { runChannelAgentTurn, type ChannelTurnInput } from "@/ai/channel-agent";
import { readChatConfig, SEARCH_HORIZON_DAYS, STUDIO_TIMEZONE } from "@/ai/config";
import { createLanguageModel } from "@/ai/model";
import { getBookingCapability } from "@/infrastructure/booking-capability";
import { createChannelRepository } from "@/infrastructure/db/channel-repository";
import { getSql } from "@/infrastructure/db/client";
import { bookingFormPath } from "@/instance/booking-form";
import { readBookingMode, type BookingMode } from "@/instance/config";
import { createBookingApprovals } from "./booking-approvals";

/**
 * What every production-wired messaging channel shares: the model, booking
 * capability, channel repository, approvals, booking mode, the Chat SDK
 * Postgres state and the site's public origin for handoff links.
 */
export type ChannelRuntimeBase = ReturnType<typeof buildBase>;

export type ChannelRuntimeBaseResult = { ok: true; base: ChannelRuntimeBase } | { ok: false; reason: string };

export function readChannelRuntimeBase(env: Record<string, string | undefined> = process.env): ChannelRuntimeBaseResult {
  const chat = readChatConfig();
  if (!chat.ok) return { ok: false, reason: `missing ${chat.missing.join(", ")}` };
  const url = env.DATABASE_URL;
  if (!url) return { ok: false, reason: "DATABASE_URL is not set" };
  const bookingMode = readBookingMode(env);
  const origin = publicOrigin(env);
  if (bookingMode === "handoff" && !origin) {
    return { ok: false, reason: "handoff mode needs PUBLIC_SITE_URL for booking-form links" };
  }
  return { ok: true, base: buildBase(chat.config, url, bookingMode, origin) };
}

function buildBase(
  chatConfig: Extract<ReturnType<typeof readChatConfig>, { ok: true }>["config"],
  databaseUrl: string,
  bookingMode: BookingMode,
  origin: string | undefined,
) {
  const capability = getBookingCapability();
  const repository = createChannelRepository(getSql());
  const signingSecret = chatConfig.signingSecret;
  const model = createLanguageModel(chatConfig);
  return {
    repository,
    approvals: createBookingApprovals({ repository, capability, signingSecret }),
    bookingMode,
    runAgent: (input: ChannelTurnInput) =>
      runChannelAgentTurn(
        {
          model,
          capability,
          signingSecret,
          timeZone: STUDIO_TIMEZONE,
          horizonDays: SEARCH_HORIZON_DAYS,
          bookingMode,
          bookingFormPath,
        },
        input,
      ),
    absoluteUrl: origin ? (path: string) => new URL(path, origin).toString() : undefined,
    // Tables come from the Supabase migration, not from the adapter at runtime.
    state: () => createPostgresState({ url: databaseUrl, autoCreateSchema: false }),
  };
}

/**
 * Public origin for links sent in chats: `PUBLIC_SITE_URL`, else the Vercel
 * production domain. A webhook has no trustworthy request origin of its own.
 */
export function publicOrigin(env: Record<string, string | undefined> = process.env): string | undefined {
  const configured = env.PUBLIC_SITE_URL?.trim();
  if (configured) return new URL(configured).origin;
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel}`;
  return undefined;
}
