"use client";

import { ArrowRight, CalendarClock } from "lucide-react";
import type { BookingUIMessage } from "@/ai/booking-agent";
import { ErrorMessage, Notice } from "@/components/booking/feedback";
import { timezoneCity } from "@/components/booking/format";
import { isSameSitePath } from "@/lib/same-site-path";
import { Details, Progress } from "./BookingApproval";

export type OpenBookingFormPart = Extract<BookingUIMessage["parts"][number], { type: "tool-openBookingForm" }>;

/**
 * Handoff mode: the slot the guest chose, with a button to the site's own
 * booking form prefilled with it. Nothing is booked here; the form collects
 * the guest's details and confirms. Every detail and the link come from the
 * server's tool output, never from model text.
 */
export function BookingHandoff({ part }: { part: OpenBookingFormPart }) {
  switch (part.state) {
    case "input-streaming":
    case "input-available":
      return <Progress>Checking the slot…</Progress>;

    case "output-error":
      return <ErrorMessage>We couldn’t prepare the booking form. Nothing was booked.</ErrorMessage>;

    case "output-available": {
      const output = part.output;
      if (output.status !== "handoff") return <Notice>{output.message}</Notice>;
      // Only same-site links are followed (the output is replayed by the client).
      if (!isSameSitePath(output.formUrl)) return <ErrorMessage>We couldn’t open the booking form.</ErrorMessage>;
      const review = output.review;
      return (
        <section
          aria-labelledby={`handoff-${part.toolCallId}`}
          data-testid="booking-handoff"
          className="rounded-2xl border border-sage-300 bg-white p-4 shadow-sm"
        >
          <h4 id={`handoff-${part.toolCallId}`} className="flex items-center gap-2 text-sm font-semibold text-ink">
            <CalendarClock aria-hidden className="size-4 text-sage-700" />
            Your chosen time
          </h4>
          <Details
            rows={[
              ["Service", review.serviceName],
              ["Date", review.dateLabel],
              ["Time", `${review.startTime}–${review.endTime} (${timezoneCity(review.timeZone)} time)`],
              ["With", review.providerName],
            ]}
          />
          <p className="mt-3 text-xs text-ink-muted">
            Not booked yet. Finish in the booking form: enter your details and confirm there.
          </p>
          <a
            href={output.formUrl}
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-sage-700 px-4 text-sm font-semibold text-white transition hover:bg-sage-800 sm:w-auto"
          >
            Continue to the booking form
            <ArrowRight aria-hidden className="size-4" />
          </a>
        </section>
      );
    }

    default:
      return null;
  }
}
