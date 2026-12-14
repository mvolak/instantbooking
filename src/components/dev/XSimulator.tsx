"use client";

import { RotateCcw, SendHorizontal } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type SimUser = { id: string; username: string; name: string };
type Inbound = { id: string; user: "alice" | "bob"; kind: "dm" | "mention"; text: string; at: string; deliveries: number };
type Outbound =
  | { id: string; kind: "dm"; participantId: string; text: string; at: string }
  | { id: string; kind: "post"; inReplyTo?: string; text: string; at: string };
type SimState = {
  bot: { id: string; username: string };
  publicReplies: boolean;
  users: Record<"alice" | "bob", SimUser>;
  inbound: Inbound[];
  outbound: Outbound[];
};

type Line = { id: string; from: "guest" | "bot"; text: string; at: string; note?: string };

/**
 * Two simulated X users talking to the bot. Every message goes through the
 * real webhook route as a signed X event; bot replies are read back from the
 * fake X API. Model calls and bookings are real.
 */
export function XSimulator() {
  const [state, setState] = useState<SimState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/dev/x-sim", { cache: "no-store" });
      if (!response.ok) throw new Error(`Simulator unavailable (${response.status})`);
      setState((await response.json()) as SimState);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  async function send(user: "alice" | "bob", kind: "dm" | "mention", text: string, deliveries: number) {
    const response = await fetch("/api/dev/x-sim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "send", user, kind, text, deliveries }),
    });
    if (!response.ok) setError(`Send failed (${response.status})`);
    await refresh();
  }

  async function reset() {
    await fetch("/api/dev/x-sim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "reset" }),
    });
    await refresh();
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-sage-700">Development only</p>
          <h1 className="font-display text-3xl">X conversation simulator</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">
            Signed X events go through <code>/api/webhooks/x</code> and the official X adapter. Replies are captured
            by a fake X API. The model and the bookings are real.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {state && (
            <span className="rounded-full bg-sand-100 px-3 py-1">
              Bot @{state.bot.username} · public replies {state.publicReplies ? "on" : "off"}
            </span>
          )}
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sand-300 px-3 py-1.5 hover:bg-sand-100"
          >
            <RotateCcw className="size-4" aria-hidden /> Reset
          </button>
        </div>
      </header>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {state && (
        <div className="grid gap-6 lg:grid-cols-3">
          {(["alice", "bob"] as const).map((key) => (
            <UserPane key={key} userKey={key} state={state} onSend={send} />
          ))}
          <PublicPane state={state} />
        </div>
      )}
    </main>
  );
}

function UserPane({
  userKey,
  state,
  onSend,
}: {
  userKey: "alice" | "bob";
  state: SimState;
  onSend: (user: "alice" | "bob", kind: "dm" | "mention", text: string, deliveries: number) => Promise<void>;
}) {
  const user = state.users[userKey];
  const [text, setText] = useState("");
  const [twice, setTwice] = useState(false);
  const [busy, setBusy] = useState(false);

  const lines: Line[] = [
    ...state.inbound
      .filter((m) => m.user === userKey && m.kind === "dm")
      .map((m) => ({
        id: m.id,
        from: "guest" as const,
        text: m.text,
        at: m.at,
        note: m.deliveries > 1 ? `delivered ${m.deliveries}×` : undefined,
      })),
    ...state.outbound
      .filter((m) => m.kind === "dm" && m.participantId === user.id)
      .map((m) => ({ id: m.id, from: "bot" as const, text: m.text, at: m.at })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  async function submit(kind: "dm" | "mention", event?: FormEvent) {
    event?.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await onSend(userKey, kind, kind === "mention" ? `@${state.bot.username} ${value}` : value, twice ? 2 : 1);
      setText("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-[32rem] flex-col rounded-2xl border border-sand-200 bg-white">
      <h2 className="border-b border-sand-200 px-4 py-3 font-medium">
        {user.name} <span className="text-ink-muted">@{user.username} · DMs</span>
      </h2>
      <ol className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
        {lines.length === 0 && <li className="text-sm text-ink-muted">No messages yet.</li>}
        {lines.map((line) => (
          <li key={`${line.from}-${line.id}`} className={line.from === "guest" ? "text-right" : ""}>
            <span
              className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-left text-sm ${
                line.from === "guest" ? "bg-sage-600 text-white" : "bg-sand-100"
              }`}
            >
              {line.text}
            </span>
            {line.note && <span className="block text-xs text-ink-muted">{line.note}</span>}
          </li>
        ))}
      </ol>
      <form onSubmit={(e) => submit("dm", e)} className="space-y-2 border-t border-sand-200 p-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Message, CONFIRM, CANCEL, STOP…"
          aria-label={`Message from ${user.name}`}
          className="w-full resize-none rounded-lg border border-sand-300 px-3 py-2 text-sm"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) void submit("dm", e);
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={twice} onChange={(e) => setTwice(e.target.checked)} /> Deliver twice
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => submit("mention")}
              className="rounded-lg border border-sand-300 px-3 py-1.5 hover:bg-sand-100 disabled:opacity-50"
            >
              Post as mention
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sage-700 px-3 py-1.5 text-white hover:bg-sage-800 disabled:opacity-50"
            >
              <SendHorizontal className="size-4" aria-hidden /> Send DM
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

function PublicPane({ state }: { state: SimState }) {
  const lines = [
    ...state.inbound
      .filter((m) => m.kind === "mention")
      .map((m) => ({ id: m.id, who: `@${state.users[m.user].username}`, text: m.text, at: m.at, bot: false })),
    ...state.outbound
      .filter((m) => m.kind === "post")
      .map((m) => ({ id: m.id, who: `@${state.bot.username}`, text: m.text, at: m.at, bot: true })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <section className="flex min-h-[32rem] flex-col rounded-2xl border border-sand-200 bg-white">
      <h2 className="border-b border-sand-200 px-4 py-3 font-medium">Public timeline</h2>
      <ol className="flex-1 space-y-3 overflow-y-auto p-4">
        {lines.length === 0 && (
          <li className="text-sm text-ink-muted">
            Mentions appear here.{" "}
            {!state.publicReplies && "Public replies are off (X_PUBLIC_REPLIES), so the bot will not answer them."}
          </li>
        )}
        {lines.map((line) => (
          <li key={line.id} className={`rounded-xl px-3 py-2 text-sm ${line.bot ? "bg-sage-50" : "bg-sand-50"}`}>
            <span className="font-medium">{line.who}</span>
            <p className="whitespace-pre-wrap">{line.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
