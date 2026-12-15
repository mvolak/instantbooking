import { createHash, randomBytes } from "node:crypto";
import type { BookingReview } from "@/ai/booking-tools";
import { longDate, wallDate, wallTime } from "@/ai/calendar";
import { BookingError, bookingReference, type BookingCapability, type SlotDetails } from "@/domain/booking";
import type { BookingRequestRepository, BookingRequestSource } from "@/infrastructure/db/booking-request-repository";
import { guestNameSchema } from "@/schemas/booking";

/** How long the guest has to open the link and confirm. */
export const BOOKING_REQUEST_TTL_MS = 15 * 60_000;

/** 32 random bytes, base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type PrepareOutcome =
  | { kind: "prepared"; requestId: string; token: string; expiresAt: Date; review: BookingReview; guestName: string }
  | { kind: "slot_not_found" | "slot_unavailable" | "invalid_input"; message: string };

/** What the guest (holding the link) may see about their request. */
export type RequestView =
  | { kind: "not_found" }
  | {
      kind: "found";
      status: "pending" | "confirmed" | "cancelled" | "expired" | "failed" | "processing";
      review: BookingReview;
      guestName: string;
      expiresAt: Date;
      reference?: string;
    };

export type ConfirmRequestOutcome =
  | { kind: "confirmed"; reference: string; review: BookingReview; guestName: string }
  | { kind: "not_found" | "expired" | "cancelled" | "slot_unavailable" | "processing" };

/** What the assistant may see when it checks a request by id: no guest name. */
export type RequestStatus =
  | { kind: "not_found" }
  | {
      kind: "found";
      status: "awaiting_guest_confirmation" | "confirmed" | "cancelled" | "expired" | "slot_unavailable";
      review: BookingReview;
      expiresAt: Date;
      reference?: string;
    };

/**
 * Booking requests from AI assistants, confirmed by the guest on the website.
 *
 * 1. prepare (assistant): validates the slot and name against the database and
 *    stores a pending request. Returns a one-time token for the confirmation
 *    link (stored only as a hash) and a separate request id. Nothing is booked
 *    and the slot is not held.
 * 2. confirm (guest, with the token): atomically claims the pending request
 *    (so it runs at most once) and books through the booking capability with a
 *    per-request idempotency key, so a retry can never create a second booking.
 * 3. cancel (guest) discards it; unconfirmed requests expire.
 *
 * The assistant never receives a management token; it can only check the
 * outcome by request id.
 */
export function createBookingRequests(deps: {
  repository: BookingRequestRepository;
  capability: BookingCapability;
  now?: () => Date;
  ttlMs?: number;
}) {
  const now = deps.now ?? (() => new Date());
  const ttlMs = deps.ttlMs ?? BOOKING_REQUEST_TTL_MS;

  async function slotReview(slotId: string): Promise<BookingReview | null> {
    try {
      return reviewOf(await deps.capability.getSlot(slotId));
    } catch (error) {
      if (error instanceof BookingError && (error.code === "SLOT_NOT_FOUND" || error.code === "INVALID_INPUT")) {
        return null;
      }
      throw error;
    }
  }

  async function prepare(source: BookingRequestSource, slotId: string, guestName: string): Promise<PrepareOutcome> {
    let slot: SlotDetails;
    try {
      slot = await deps.capability.getSlot(slotId);
    } catch (error) {
      if (error instanceof BookingError && (error.code === "SLOT_NOT_FOUND" || error.code === "INVALID_INPUT")) {
        return { kind: "slot_not_found", message: "That slot does not exist. Nothing was booked." };
      }
      throw error;
    }
    if (!slot.available) {
      return { kind: "slot_unavailable", message: "That time is no longer available. Nothing was booked." };
    }
    const name = guestNameSchema.safeParse(guestName);
    if (!name.success) {
      return { kind: "invalid_input", message: name.error.issues.map((i) => i.message).join("; ") };
    }

    const token = randomBytes(32).toString("base64url");
    const at = now();
    const row = await deps.repository.create({
      source,
      tokenHash: hashToken(token),
      slotId,
      guestName: name.data,
      idempotencyKey: `request-${randomBytes(24).toString("base64url")}`,
      expiresAt: new Date(at.getTime() + ttlMs),
      now: at,
    });
    return {
      kind: "prepared",
      requestId: row.id,
      token,
      expiresAt: row.expiresAt,
      review: reviewOf(slot),
      guestName: row.guestName,
    };
  }

  async function view(token: string): Promise<RequestView> {
    if (!TOKEN_PATTERN.test(token)) return { kind: "not_found" };
    const row = await deps.repository.findByTokenHash(hashToken(token), now());
    if (!row) return { kind: "not_found" };
    const review = await slotReview(row.slotId);
    if (!review) return { kind: "not_found" };
    return {
      kind: "found",
      status: row.status === "executing" ? "processing" : row.status,
      review,
      guestName: row.guestName,
      expiresAt: row.expiresAt,
      ...(row.bookingId ? { reference: bookingReference(row.bookingId) } : {}),
    };
  }

  async function confirm(token: string): Promise<ConfirmRequestOutcome> {
    if (!TOKEN_PATTERN.test(token)) return { kind: "not_found" };
    const tokenHash = hashToken(token);
    const claimed = await deps.repository.claim(tokenHash, now());

    if (!claimed) {
      // Not claimable: say why. A request that is already confirmed is reported
      // as confirmed again, so a double click or a reload is harmless.
      const row = await deps.repository.findByTokenHash(tokenHash, now());
      if (!row) return { kind: "not_found" };
      switch (row.status) {
        case "confirmed": {
          const review = await slotReview(row.slotId);
          if (!review || !row.bookingId) return { kind: "not_found" };
          return { kind: "confirmed", reference: bookingReference(row.bookingId), review, guestName: row.guestName };
        }
        case "executing":
          return { kind: "processing" };
        case "failed":
          return { kind: "slot_unavailable" };
        case "cancelled":
          return { kind: "cancelled" };
        default:
          return { kind: "expired" };
      }
    }

    try {
      const result = await deps.capability.createBooking(claimed.slotId, claimed.guestName, claimed.idempotencyKey);
      await deps.repository.complete(claimed.id, result.booking.id, now());
      const review = reviewOf(await deps.capability.getSlot(claimed.slotId));
      return {
        kind: "confirmed",
        reference: bookingReference(result.booking.id),
        review,
        guestName: result.booking.guestName,
      };
    } catch (error) {
      if (
        error instanceof BookingError &&
        (error.code === "SLOT_ALREADY_BOOKED" || error.code === "SLOT_UNAVAILABLE" || error.code === "SLOT_NOT_FOUND")
      ) {
        await deps.repository.release(claimed.id, "failed", now());
        return { kind: "slot_unavailable" };
      }
      // Unexpected failure: put it back so the guest can try again. The
      // idempotency key makes that retry safe.
      await deps.repository.release(claimed.id, "pending", now());
      throw error;
    }
  }

  async function cancel(token: string): Promise<{ kind: "cancelled" | "not_cancellable" | "not_found" }> {
    if (!TOKEN_PATTERN.test(token)) return { kind: "not_found" };
    const tokenHash = hashToken(token);
    if (await deps.repository.cancel(tokenHash, now())) return { kind: "cancelled" };
    return (await deps.repository.findByTokenHash(tokenHash, now())) ? { kind: "not_cancellable" } : { kind: "not_found" };
  }

  async function status(requestId: string): Promise<RequestStatus> {
    if (!UUID_PATTERN.test(requestId)) return { kind: "not_found" };
    const row = await deps.repository.findById(requestId, now());
    if (!row) return { kind: "not_found" };
    const review = await slotReview(row.slotId);
    if (!review) return { kind: "not_found" };
    const mapped =
      row.status === "pending" || row.status === "executing"
        ? "awaiting_guest_confirmation"
        : row.status === "failed"
          ? "slot_unavailable"
          : row.status;
    return {
      kind: "found",
      status: mapped,
      review,
      expiresAt: row.expiresAt,
      ...(row.bookingId ? { reference: bookingReference(row.bookingId) } : {}),
    };
  }

  return { prepare, view, confirm, cancel, status };
}

export type BookingRequests = ReturnType<typeof createBookingRequests>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

function reviewOf(slot: SlotDetails): BookingReview {
  const date = wallDate(slot.startsAtLocal);
  return {
    serviceName: slot.serviceName,
    providerName: slot.providerName,
    date,
    dateLabel: longDate(date),
    startTime: wallTime(slot.startsAtLocal),
    endTime: wallTime(slot.endsAtLocal),
    timeZone: slot.providerTimezone,
  };
}
