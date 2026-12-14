import { createHmac } from "node:crypto";

/**
 * Builds X Activity API webhook deliveries exactly as the adapter receives
 * them, signed like X signs them. The simulator and the tests send these
 * through the real webhook route, so signature checks, parsing, de-duplication
 * and self-message suppression all run as in production.
 */

export type SimUser = { id: string; username: string; name: string };

export const SIM_USERS = {
  alice: { id: "1000000000000000001", username: "alice_demo", name: "Alice Demo" },
  bob: { id: "1000000000000000002", username: "bob_demo", name: "Bob Demo" },
} as const satisfies Record<string, SimUser>;

export type SimUserKey = keyof typeof SIM_USERS;

/** `dm.received` (or `dm.sent`, for the bot's own echoes). */
export function dmEnvelope(e: {
  eventId: string;
  sender: SimUser;
  recipientId: string;
  text: string;
  at?: Date;
  eventType?: "dm.received" | "dm.sent";
}) {
  return {
    data: {
      event_type: e.eventType ?? "dm.received",
      payload: {
        direct_message_events: [
          {
            id: e.eventId,
            type: "message_create",
            created_timestamp: String((e.at ?? new Date()).getTime()),
            message_create: {
              sender_id: e.sender.id,
              target: { recipient_id: e.recipientId },
              message_data: { text: e.text },
            },
          },
        ],
      },
      includes: { users: [e.sender] },
    },
  };
}

/** `post.mention.create`: a public post that mentions the bot. */
export function mentionEnvelope(e: { postId: string; author: SimUser; text: string; conversationId?: string; at?: Date }) {
  return {
    data: {
      event_type: "post.mention.create",
      payload: {
        post: {
          id: e.postId,
          text: e.text,
          author_id: e.author.id,
          conversation_id: e.conversationId ?? e.postId,
          created_at: (e.at ?? new Date()).toISOString(),
        },
      },
      includes: { users: [e.author] },
    },
  };
}

/** The `x-twitter-webhooks-signature` header value for a raw body. */
export function signWebhookBody(consumerSecret: string, body: string): string {
  return `sha256=${createHmac("sha256", consumerSecret).update(body, "utf8").digest("base64")}`;
}

/** A signed webhook POST, as X would send it. */
export function signedWebhookRequest(url: string, consumerSecret: string, envelope: unknown, signature?: string) {
  const body = JSON.stringify(envelope);
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-twitter-webhooks-signature": signature ?? signWebhookBody(consumerSecret, body),
    },
    body,
  });
}

/** Snowflake-like numeric id, unique per call within a process. */
let counter = 0;
export function simId(): string {
  counter = (counter + 1) % 1000;
  return `${Date.now()}${String(counter).padStart(3, "0")}${Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0")}`;
}
