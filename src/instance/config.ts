/**
 * Instance layer: everything that makes the AI booking component belong to one
 * business. The AI core (instructions, tools, MCP server, llms.txt) reads these
 * values and never hardcodes a business name, language or time zone itself.
 *
 * A site that embeds the component (for example Redpoint Clinic) replaces this
 * file with its own values; nothing else in the core needs to change.
 */

/**
 * How a booking found by the assistant is completed:
 * - `in-chat`: the guest approves in a card inside the chat and the server
 *   books it (this repo's own booking backend).
 * - `handoff`: the assistant only finds and explains options, then opens the
 *   site's existing booking form prefilled with the chosen slot. Contact
 *   details, verification and confirmation stay in that form.
 */
export type BookingMode = "in-chat" | "handoff";

export type InstanceConfig = {
  /** Machine name, used for the MCP server name (lowercase, dashes). */
  id: string;
  /** Public business name, e.g. "Motion Studio". */
  name: string;
  /** Short description that follows the name: "a physiotherapy studio in Prague". */
  description: string;
  /** IANA time zone for "today", "Thursday", "afternoon"… */
  timeZone: string;
  /** How far ahead the assistant may search (days, including today). */
  horizonDays: number;
  /** Language the assistant replies in, as an English name ("English", "Czech"). */
  replyLanguage: string;
  /** Default booking mode (see `BookingMode`). */
  bookingMode: BookingMode;
  /** Optional business-specific rules appended to the assistant's instructions. */
  extraRules?: readonly string[];
};

export const instance: InstanceConfig = {
  id: "motion-studio",
  name: "Motion Studio",
  description: "a physiotherapy studio in Prague",
  timeZone: "Europe/Prague",
  horizonDays: 31,
  replyLanguage: "English",
  bookingMode: "in-chat",
};

/**
 * The booking mode for this deployment: `AI_BOOKING_MODE` (`in-chat` or
 * `handoff`) overrides the instance default, e.g. to try handoff locally.
 */
export function readBookingMode(
  env: Record<string, string | undefined> = process.env,
  fallback: BookingMode = instance.bookingMode,
): BookingMode {
  const value = env.AI_BOOKING_MODE?.trim().toLowerCase();
  return value === "handoff" || value === "in-chat" ? value : fallback;
}
