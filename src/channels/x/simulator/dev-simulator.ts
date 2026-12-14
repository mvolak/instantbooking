import "server-only";
import { getSql } from "@/infrastructure/db/client";
import { readXChannelConfig, type XChannelConfig } from "../config";
import {
  dmEnvelope,
  mentionEnvelope,
  signedWebhookRequest,
  simId,
  SIM_USERS,
  type SimUserKey,
} from "./events";
import { createFakeXApi, type FakeXApi } from "./fake-x-api";

/**
 * Development-only X simulator: sends signed events for two simulated users to
 * the real webhook route and records the bot's outbound calls via the fake X
 * API. One instance per dev server process.
 */

export type SimInbound = {
  id: string;
  user: SimUserKey;
  kind: "dm" | "mention";
  text: string;
  at: string;
  deliveries: number;
};

type DevSimulator = { config: XChannelConfig; api: FakeXApi; inbound: SimInbound[] };

const globalForSim = globalThis as typeof globalThis & { __instantBookingXSim?: DevSimulator };

/** The simulator, or null unless X_CHANNEL_MODE=simulator (never in production). */
export function getDevSimulator(): DevSimulator | null {
  const x = readXChannelConfig();
  if (!x.ok || x.config.mode !== "simulator") return null;
  if (!globalForSim.__instantBookingXSim) {
    const config = x.config;
    const webhookUrl = webhookUrlFor(config);
    const api = createFakeXApi({
      bot: { id: config.botUserId, username: config.botUserName },
      // Like X, echo every DM the bot sends back as a signed `dm.sent` event.
      // The adapter must recognise it as the bot's own and ignore it.
      onDmSent: (dm) => {
        const envelope = dmEnvelope({
          eventId: dm.id,
          sender: { id: config.botUserId, username: config.botUserName, name: config.botUserName },
          recipientId: dm.participantId,
          text: dm.text,
          eventType: "dm.sent",
        });
        void fetch(signedWebhookRequest(webhookUrl, config.consumerSecret, envelope)).catch(() => undefined);
      },
    });
    globalForSim.__instantBookingXSim = { config, api, inbound: [] };
  }
  return globalForSim.__instantBookingXSim;
}

/** Sends one simulated message (optionally delivered twice, like an X retry). */
export async function sendSimulated(
  sim: DevSimulator,
  input: { user: SimUserKey; kind: "dm" | "mention"; text: string; deliveries: number },
): Promise<number[]> {
  const author = SIM_USERS[input.user];
  const id = simId();
  const envelope =
    input.kind === "dm"
      ? dmEnvelope({ eventId: id, sender: author, recipientId: sim.config.botUserId, text: input.text })
      : mentionEnvelope({ postId: id, author, text: input.text });
  sim.inbound.push({ id, user: input.user, kind: input.kind, text: input.text, at: new Date().toISOString(), deliveries: input.deliveries });

  const url = webhookUrlFor(sim.config);
  const responses = await Promise.all(
    Array.from({ length: input.deliveries }, () => fetch(signedWebhookRequest(url, sim.config.consumerSecret, envelope))),
  );
  return responses.map((r) => r.status);
}

/**
 * Clears the transcript and the simulated users' channel state (history,
 * pending approvals, opt-outs). Bookings they made stay: they are real rows.
 */
export async function resetSimulator(sim: DevSimulator) {
  sim.api.reset();
  sim.inbound.length = 0;
  const ids = Object.values(SIM_USERS).map((u) => u.id);
  const sql = getSql();
  await sql`delete from public.channel_conversations where channel = 'x' and external_user_id = any(${ids})`;
  await sql`
    update public.channel_booking_approvals set status = 'cancelled', decided_at = now()
    where channel = 'x' and external_user_id = any(${ids}) and status = 'pending'
  `;
  await sql`delete from public.channel_principals where channel = 'x' and external_user_id = any(${ids})`;
}

function webhookUrlFor(config: XChannelConfig): string {
  return new URL("/api/webhooks/x", config.apiBaseUrl).toString();
}
