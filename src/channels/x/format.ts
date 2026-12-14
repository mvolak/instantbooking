import type { BookingReview, ConfirmedBooking } from "@/ai/booking-tools";

/**
 * Plain-text presentation for X. X has no cards or buttons, so everything the
 * guest needs (times, the booking to confirm, the result) is short text built
 * from authoritative domain data.
 */

/** X post limit (characters, weighted counting simplified to code points). */
export const X_POST_LIMIT = 280;
/** X DM limit is 10,000 characters; booking replies stay far below it. */
export const X_DM_LIMIT = 10_000;

export function formatAvailability({ dateLabel, times }: { dateLabel: string; times: string[] }): string {
  if (times.length === 0) return `${dateLabel}:\nNo free times.`;
  return `${dateLabel}:\n${times.join(", ")}\n\nReply with your preferred time.`;
}

export function formatApprovalRequest({
  review,
  guestName,
  expiresInMinutes,
}: {
  review: BookingReview;
  guestName: string;
  expiresInMinutes: number;
}): string {
  return [
    "Please confirm:",
    "",
    `Service: ${review.serviceName}`,
    `Date: ${review.dateLabel}`,
    `Time: ${review.startTime}`,
    `Guest: ${oneLine(guestName)}`,
    "",
    `Reply CONFIRM or CANCEL (valid for ${expiresInMinutes} minutes).`,
  ].join("\n");
}

export function formatConfirmation(booking: ConfirmedBooking): string {
  return ["Booking confirmed.", `Reference: ${booking.reference}`, `${booking.dateLabel}, ${booking.startTime}.`].join(
    "\n",
  );
}

export const X_MESSAGES = {
  nothingToConfirm: "There is no booking waiting for confirmation. Tell me which day and time you would like.",
  expired: "That booking request has expired, so nothing was booked. Would you like me to check the times again?",
  cancelled: "Cancelled. Nothing was booked.",
  slotTaken: "Sorry, that time was just taken by someone else, so nothing was booked. Would you like other times?",
  unavailable: "Sorry, I can't help right now. Please try again in a few minutes.",
  emptyReply: "Sorry, I didn't catch that. Which day would you like to come in?",
  optedOut: "You won't receive any more messages from us. Send START if you change your mind.",
  optedIn: "Welcome back! Ask me about services or free appointment times.",
} as const;

/**
 * Model text as X plain text: Markdown emphasis, headings and code fences are
 * removed, links become "label (url)", bullets become "•".
 */
export function toPlainText(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[ \t]*[-*][ \t]+/gm, "• ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Shortens text to `limit` characters at a word boundary, ending with "…". */
export function clampText(text: string, limit: number): string {
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const cut = chars.slice(0, limit - 1).join("");
  const boundary = cut.search(/\s\S*$/);
  return `${(boundary > limit * 0.5 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

export function formatDmReply(text: string): string {
  return clampText(toPlainText(text), 2_000);
}

/** One public post. Leading @handles are left to the adapter's reply threading. */
export function formatPublicReply(text: string): string {
  return clampText(toPlainText(text).replace(/\s*\n+\s*/g, " "), X_POST_LIMIT);
}

/** Guest-provided text shown back on one line. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
