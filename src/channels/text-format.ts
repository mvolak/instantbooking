import type { BookingReview, ConfirmedBooking } from "@/ai/booking-tools";

/**
 * Plain-text presentation shared by the messaging channels (X, Telegram).
 * Everything the guest needs to act on (the booking to confirm, the result,
 * the booking-form link) is short text built from authoritative domain data,
 * never from model output.
 */

/** Longest model-written reply sent in a private chat. */
export const DM_REPLY_LIMIT = 2_000;

/**
 * Fixed replies of the private-chat flow. A site with another reply language
 * passes its own translation (see `createDmConversation`).
 */
export type DmMessages = {
  nothingToConfirm: string;
  expired: string;
  cancelled: string;
  slotTaken: string;
  unavailable: string;
  emptyReply: string;
  optedOut: string;
  optedIn: string;
  /** First contact (Telegram's /start) from someone who never opted out. */
  welcome: string;
  /** Labels of the server-written approval, confirmation and handoff messages. */
  labels: {
    pleaseConfirm: string;
    service: string;
    date: string;
    time: string;
    guest: string;
    replyConfirm: (minutes: number) => string;
    confirmed: string;
    reference: string;
    handoffIntro: string;
    handoffNotHeld: string;
  };
};

export const DM_MESSAGES_EN: DmMessages = {
  nothingToConfirm: "There is no booking waiting for confirmation. Tell me which day and time you would like.",
  expired: "That booking request has expired, so nothing was booked. Would you like me to check the times again?",
  cancelled: "Cancelled. Nothing was booked.",
  slotTaken: "Sorry, that time was just taken by someone else, so nothing was booked. Would you like other times?",
  unavailable: "Sorry, I can't help right now. Please try again in a few minutes.",
  emptyReply: "Sorry, I didn't catch that. Which day would you like to come in?",
  optedOut: "You won't receive any more messages from us. Send START if you change your mind.",
  optedIn: "Welcome back! Ask me about services or free appointment times.",
  welcome: "Hi! I'm the booking assistant. Ask me about services or free appointment times.",
  labels: {
    pleaseConfirm: "Please confirm:",
    service: "Service",
    date: "Date",
    time: "Time",
    guest: "Guest",
    replyConfirm: (minutes) => `Reply CONFIRM or CANCEL (valid for ${minutes} minutes).`,
    confirmed: "Booking confirmed.",
    reference: "Reference",
    handoffIntro: "Complete your booking in the booking form:",
    handoffNotHeld: "The time is not held until you finish the form.",
  },
};

export function formatAvailability({ dateLabel, times }: { dateLabel: string; times: string[] }): string {
  if (times.length === 0) return `${dateLabel}:\nNo free times.`;
  return `${dateLabel}:\n${times.join(", ")}\n\nReply with your preferred time.`;
}

export function formatApprovalRequest(
  {
    review,
    guestName,
    expiresInMinutes,
  }: {
    review: BookingReview;
    guestName: string;
    expiresInMinutes: number;
  },
  labels: DmMessages["labels"] = DM_MESSAGES_EN.labels,
): string {
  return [
    labels.pleaseConfirm,
    "",
    `${labels.service}: ${review.serviceName}`,
    `${labels.date}: ${review.dateLabel}`,
    `${labels.time}: ${review.startTime}`,
    `${labels.guest}: ${oneLine(guestName)}`,
    "",
    labels.replyConfirm(expiresInMinutes),
  ].join("\n");
}

export function formatConfirmation(booking: ConfirmedBooking, labels: DmMessages["labels"] = DM_MESSAGES_EN.labels): string {
  return [labels.confirmed, `${labels.reference}: ${booking.reference}`, `${booking.dateLabel}, ${booking.startTime}.`].join(
    "\n",
  );
}

/** Handoff mode: the chosen slot and an absolute link to the prefilled booking form. */
export function formatHandoff(
  { review, url }: { review: BookingReview; url: string },
  labels: DmMessages["labels"] = DM_MESSAGES_EN.labels,
): string {
  return [
    `${review.serviceName}`,
    `${review.dateLabel}, ${review.startTime}`,
    "",
    labels.handoffIntro,
    url,
    "",
    labels.handoffNotHeld,
  ].join("\n");
}

/**
 * Model text as plain text: Markdown emphasis, headings and code fences are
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
  return clampText(toPlainText(text), DM_REPLY_LIMIT);
}

/** Guest-provided text shown back on one line. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
