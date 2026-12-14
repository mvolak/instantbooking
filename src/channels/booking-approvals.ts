import { createHmac } from "node:crypto";
import type { ConfirmedBooking, PreparedBooking } from "@/ai/booking-tools";
import { longDate, wallDate, wallTime } from "@/ai/calendar";
import { sealBookingAccess } from "@/ai/secrets";
import { BookingError, bookingReference, type Booking, type BookingCapability } from "@/domain/booking";
import type { ApprovalOwner, ChannelRepository } from "@/infrastructure/db/channel-repository";

/** How long a prepared booking waits for CONFIRM. */
export const APPROVAL_TTL_MS = 10 * 60_000;

export type ConfirmOutcome =
  | { kind: "confirmed"; booking: ConfirmedBooking }
  | { kind: "nothing_pending" }
  | { kind: "expired" }
  | { kind: "slot_unavailable" };

export type CancelOutcome = { kind: "cancelled" } | { kind: "nothing_pending" } | { kind: "expired" };

/**
 * Server-enforced booking approval for text channels. This, not the model,
 * decides whether a booking is made:
 *
 * 1. prepare: the agent's createBooking stores one pending approval bound to
 *    the verified sender, the thread, the exact slot and guest name, and the
 *    inbound event; it supersedes any earlier pending one and expires.
 * 2. confirm: the sender's own CONFIRM atomically claims their pending approval
 *    (so it runs at most once) and books it through the booking capability. The
 *    idempotency key is derived from the approval id, so a retry can never
 *    create a second booking; slot conflicts are left to the database.
 * 3. cancel: the sender's CANCEL discards it.
 */
export function createBookingApprovals(deps: {
  repository: ChannelRepository;
  capability: BookingCapability;
  signingSecret: string;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  async function prepare(owner: ApprovalOwner, requestEventId: string, booking: PreparedBooking) {
    const result = await deps.repository.prepareApproval(owner, {
      slotId: booking.slotId,
      guestName: booking.guestName,
      requestEventId,
      now: now(),
      ttlMs: APPROVAL_TTL_MS,
    });
    if (result.kind === "busy") throw new Error("A booking for this conversation is being confirmed right now");
    return result.approval;
  }

  async function confirm(owner: ApprovalOwner): Promise<ConfirmOutcome> {
    const at = now();
    const expired = await deps.repository.expirePending(owner, at);
    const approval = await deps.repository.claimPending(owner, at);
    if (!approval) return expired > 0 ? { kind: "expired" } : { kind: "nothing_pending" };

    try {
      const result = await deps.capability.createBooking(
        approval.slotId,
        approval.guestName,
        approvalIdempotencyKey(deps.signingSecret, approval.id),
      );
      await deps.repository.completeApproval(owner, approval.id, {
        bookingId: result.booking.id,
        sealedAccess: sealBookingAccess(deps.signingSecret, {
          bookingId: result.booking.id,
          managementToken: result.managementToken,
        }),
        now: now(),
      });
      return { kind: "confirmed", booking: toConfirmedBooking(result.booking) };
    } catch (error) {
      if (
        error instanceof BookingError &&
        (error.code === "SLOT_ALREADY_BOOKED" || error.code === "SLOT_UNAVAILABLE" || error.code === "SLOT_NOT_FOUND")
      ) {
        await deps.repository.finishApproval(approval.id, "failed", now());
        return { kind: "slot_unavailable" };
      }
      // Unexpected failure: put it back so the guest can try CONFIRM again.
      // The idempotency key makes that retry safe.
      await deps.repository.finishApproval(approval.id, "pending", now());
      throw error;
    }
  }

  async function cancel(owner: ApprovalOwner): Promise<CancelOutcome> {
    const at = now();
    const expired = await deps.repository.expirePending(owner, at);
    if (await deps.repository.cancelPending(owner, at)) return { kind: "cancelled" };
    return expired > 0 ? { kind: "expired" } : { kind: "nothing_pending" };
  }

  return { prepare, confirm, cancel };
}

export type BookingApprovals = ReturnType<typeof createBookingApprovals>;

/** Deterministic per approval and unguessable without the server secret. */
export function approvalIdempotencyKey(secret: string, approvalId: string): string {
  const key = createHmac("sha256", secret).update("instantbooking:channel-approval:v1").digest();
  return `channel-${createHmac("sha256", key).update(approvalId).digest("base64url")}`;
}

export function toConfirmedBooking(booking: Booking): ConfirmedBooking {
  const date = wallDate(booking.startsAtLocal);
  return {
    reference: bookingReference(booking.id),
    serviceName: booking.serviceName,
    providerName: booking.providerName,
    date,
    dateLabel: longDate(date),
    startTime: wallTime(booking.startsAtLocal),
    endTime: wallTime(booking.endsAtLocal),
    timeZone: booking.providerTimezone,
    guestName: booking.guestName,
    status: booking.status,
  };
}
