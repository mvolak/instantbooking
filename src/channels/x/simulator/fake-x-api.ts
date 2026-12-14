import { simId } from "./events";

/**
 * A minimal in-memory stand-in for the X API v2 endpoints the adapter calls
 * (identity, DM send, reply post, likes). The adapter is pointed at it with
 * `apiBaseUrl`, so everything above the HTTP call is the production code path.
 * It records what the bot sent; it never contacts X.
 */

export type SentDm = { id: string; kind: "dm"; participantId: string; text: string; at: string };
export type SentPost = { id: string; kind: "post"; inReplyTo?: string; text: string; at: string };
export type Outbound = SentDm | SentPost;

export type FakeXApi = {
  handle(request: Request): Promise<Response>;
  outbound(): Outbound[];
  reset(): void;
};

export function createFakeXApi(options: {
  bot: { id: string; username: string; name?: string };
  /** Called after each DM the bot sends, e.g. to deliver X's `dm.sent` echo. */
  onDmSent?: (dm: SentDm) => void;
  /** Overrides for failure tests: return a Response to short-circuit. */
  intercept?: (path: string, method: string) => Response | undefined;
}): FakeXApi {
  let sent: Outbound[] = [];

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Accept any mount point: only the part from /2/ on matters.
    const path = url.pathname.slice(url.pathname.indexOf("/2/"));
    const method = request.method.toUpperCase();
    const intercepted = options.intercept?.(path, method);
    if (intercepted) return intercepted;

    if (method === "GET" && path === "/2/users/me") {
      return Response.json({ data: { id: options.bot.id, username: options.bot.username, name: options.bot.name ?? options.bot.username } });
    }

    const dmSend = path.match(/^\/2\/dm_conversations\/with\/([^/]+)\/messages$/);
    if (method === "POST" && dmSend) {
      const body = (await request.json()) as { text?: string };
      const dm: SentDm = {
        id: simId(),
        kind: "dm",
        participantId: decodeURIComponent(dmSend[1]),
        text: body.text ?? "",
        at: new Date().toISOString(),
      };
      sent.push(dm);
      options.onDmSent?.(dm);
      return Response.json({ data: { dm_conversation_id: `${options.bot.id}-${dm.participantId}`, dm_event_id: dm.id } });
    }

    const dmEvents = path.match(/^\/2\/dm_conversations\/with\/([^/]+)\/dm_events$/);
    if (method === "GET" && dmEvents) {
      const participantId = decodeURIComponent(dmEvents[1]);
      const data = sent
        .filter((m): m is SentDm => m.kind === "dm" && m.participantId === participantId)
        .map((m) => ({ id: m.id, text: m.text, sender_id: options.bot.id, created_at: m.at }));
      return Response.json({ data, meta: {} });
    }

    if (method === "POST" && path === "/2/tweets") {
      const body = (await request.json()) as { text?: string; reply?: { in_reply_to_tweet_id?: string } };
      const post: SentPost = {
        id: simId(),
        kind: "post",
        inReplyTo: body.reply?.in_reply_to_tweet_id,
        text: body.text ?? "",
        at: new Date().toISOString(),
      };
      sent.push(post);
      return Response.json({ data: { id: post.id, text: post.text } });
    }

    if (path.match(/^\/2\/users\/[^/]+\/likes/)) return Response.json({ data: { liked: method === "POST" } });

    return Response.json({ errors: [{ message: `Not simulated: ${method} ${path}` }] }, { status: 404 });
  }

  return {
    handle,
    outbound: () => [...sent],
    reset: () => {
      sent = [];
    },
  };
}
