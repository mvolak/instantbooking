"use client";

import { Activity, CircleCheck, CircleX, Clock, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { BookingReview } from "@/ai/booking-tools";

type RequestStatus = "pending" | "confirmed" | "cancelled" | "expired" | "failed" | "processing";

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      status: RequestStatus;
      review: BookingReview;
      guestName: string;
      expiresAt: string;
      reference?: string;
      busy?: "confirm" | "cancel";
      notice?: string;
    };

type ApiBody = { data?: Record<string, unknown>; error?: { message?: string } };

async function call(action: "view" | "confirm" | "cancel", token: string): Promise<{ ok: boolean; body: ApiBody }> {
  try {
    const response = await fetch("/api/booking-requests", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ action, token }),
    });
    return { ok: response.ok, body: (await response.json().catch(() => ({}))) as ApiBody };
  } catch {
    return { ok: false, body: { error: { message: "Could not reach the server. Check your connection." } } };
  }
}

/** Review and confirm a booking an AI assistant prepared. Nothing is booked until Confirm. */
export function BookingRequestReview() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const token = useRef("");

  useEffect(() => {
    // The fragment is never sent to the server with the page request. It stays
    // in the address bar so a reload still works; the token is single-use for
    // booking and expires.
    token.current = window.location.hash.slice(1);
    if (!token.current) {
      setState({ kind: "missing" });
      return;
    }
    void call("view", token.current).then(({ ok, body }) => {
      if (!ok || !body.data) {
        setState({ kind: "error", message: body.error?.message ?? "This booking link is not valid." });
        return;
      }
      // The API's own `kind` ("found") must not override the page state.
      const d = body.data as Omit<Extract<State, { kind: "ready" }>, "kind">;
      setState({ ...d, kind: "ready" });
    });
    // Opening another request link in the same tab only changes the fragment:
    // start over so that request is shown, not the previous one.
    const restart = () => window.location.reload();
    window.addEventListener("hashchange", restart);
    return () => window.removeEventListener("hashchange", restart);
  }, []);

  async function decide(action: "confirm" | "cancel") {
    if (state.kind !== "ready") return;
    setState({ ...state, busy: action, notice: undefined });
    const { ok, body } = await call(action, token.current);
    if (!ok || !body.data) {
      setState({ ...state, busy: undefined, notice: body.error?.message ?? "Something went wrong. Please try again." });
      return;
    }
    const kind = body.data.kind as string;
    const next: Partial<Extract<State, { kind: "ready" }>> =
      kind === "confirmed"
        ? { status: "confirmed", reference: body.data.reference as string }
        : kind === "cancelled"
          ? { status: "cancelled" }
          : kind === "slot_unavailable"
            ? { status: "failed" }
            : kind === "processing"
              ? { status: "processing" }
              : kind === "not_cancellable"
                ? { notice: "This request can no longer be cancelled." }
                : { status: "expired" };
    setState({ ...state, busy: undefined, ...next });
  }

  return (
    <div className="min-h-dvh bg-sand-50">
      <header className="mx-auto flex w-full max-w-xl items-center px-5 py-5">
        <Link href="/" className="inline-flex items-center gap-2 rounded-lg font-semibold text-ink">
          <span className="grid size-8 place-items-center rounded-lg bg-sage-700 text-white">
            <Activity aria-hidden className="size-4.5" />
          </span>
          Motion Studio
        </Link>
      </header>
      <main className="mx-auto w-full max-w-xl px-5 pb-16">
        <div className="rounded-3xl border border-sand-200 bg-white p-6 shadow-sm sm:p-8" aria-live="polite">
          <Body state={state} onDecide={decide} />
        </div>
      </main>
    </div>
  );
}

function Body({ state, onDecide }: { state: State; onDecide: (action: "confirm" | "cancel") => void }) {
  if (state.kind === "loading") {
    return (
      <p className="flex items-center gap-2 text-sm text-ink-muted">
        <LoaderCircle aria-hidden className="size-4 animate-spin" /> Loading your booking request…
      </p>
    );
  }
  if (state.kind === "missing" || state.kind === "error") {
    return (
      <Message
        icon={<CircleX aria-hidden className="size-7" />}
        title="Link not valid"
        text={
          state.kind === "error"
            ? state.message
            : "This page needs the full link from your assistant. Ask your assistant for a new one."
        }
      />
    );
  }

  const rows: [string, string][] = [
    ["Service", state.review.serviceName],
    ["Date", state.review.dateLabel],
    ["Time", `${state.review.startTime}–${state.review.endTime} (Prague time)`],
    ["With", state.review.providerName],
    ["Name", state.guestName],
    ...(state.reference ? ([["Reference", state.reference]] as [string, string][]) : []),
  ];
  const details = (
    <dl className="mt-6 divide-y divide-sand-200 rounded-2xl border border-sand-200 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 px-4 py-3">
          <dt className="text-ink-muted">{label}</dt>
          <dd className={`text-right font-medium text-ink ${label === "Reference" ? "font-mono tracking-wider" : ""}`}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );

  if (state.status === "confirmed") {
    return (
      <div data-testid="request-confirmed">
        <Message
          icon={<CircleCheck aria-hidden className="size-7" />}
          title="You’re booked!"
          text="Please note your reference and arrive a few minutes early. You can close this page; your assistant can check the booking."
        />
        {details}
      </div>
    );
  }
  if (state.status !== "pending") {
    const text: Record<Exclude<RequestStatus, "pending" | "confirmed">, string> = {
      cancelled: "You cancelled this request. Nothing was booked.",
      expired: "This request expired. Nothing was booked. Ask your assistant to prepare it again.",
      failed: "Someone else just booked this time. Nothing was booked. Ask your assistant for another time.",
      processing: "This booking is being confirmed. Reload the page in a moment.",
    };
    return (
      <div data-testid={`request-${state.status}`}>
        <Message icon={<Clock aria-hidden className="size-7" />} title="Not booked" text={text[state.status]} />
        {details}
      </div>
    );
  }

  return (
    <div data-testid="request-pending">
      <h1 className="font-display text-2xl font-semibold text-ink">Confirm your booking</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Your AI assistant prepared this booking. Nothing is booked until you press Confirm.
      </p>
      {details}
      <p className="mt-3 text-xs text-ink-muted">
        Valid until {new Date(state.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
      </p>
      {state.notice && (
        <p role="alert" className="mt-4 rounded-xl bg-sand-100 px-4 py-3 text-sm text-ink">
          {state.notice}
        </p>
      )}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          disabled={!!state.busy}
          onClick={() => onDecide("confirm")}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-sage-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-sage-800 disabled:opacity-60"
        >
          {state.busy === "confirm" && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
          Confirm booking
        </button>
        <button
          type="button"
          disabled={!!state.busy}
          onClick={() => onDecide("cancel")}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-sand-300 bg-white px-4 py-3 text-sm font-semibold text-ink transition hover:border-sage-400 disabled:opacity-60"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function Message({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="text-center">
      <div className="mx-auto grid size-14 place-items-center rounded-full bg-sage-100 text-sage-700">{icon}</div>
      <h1 className="font-display mt-4 text-2xl font-semibold text-ink">{title}</h1>
      <p className="mt-2 text-sm text-ink-muted">{text}</p>
    </div>
  );
}
