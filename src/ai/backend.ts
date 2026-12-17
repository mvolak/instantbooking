import type { AvailableDate, AvailableSlot, Service, SlotDetails } from "@/domain/booking";

/**
 * The port between the AI booking component and a booking system. The
 * assistant's read tools (and the handoff tool) need only these operations, so
 * any booking system that can answer them can be driven by the assistant:
 *
 * - this repo's own booking capability (`createBookingCapability`) satisfies it
 *   as-is;
 * - a site with its own booking system (for example Redpoint Clinic) writes a
 *   small adapter onto its domain functions.
 *
 * Slot ids are opaque to the assistant. An adapter may encode them (for example
 * service, therapist and start time) as long as `getSlot` can resolve them and
 * they contain no secrets. Errors follow `BookingError` codes
 * (`SERVICE_NOT_FOUND`, `SLOT_NOT_FOUND`, `INVALID_INPUT`).
 *
 * Booking itself is not part of this port: in `handoff` mode the site's own
 * booking form completes the booking; in `in-chat` mode the full
 * `BookingCapability` is required.
 */
export type BookingReadBackend = {
  listServices(): Promise<Service[]>;
  /** One entry per day for `days` consecutive local days starting today. */
  findAvailableDates(serviceId: string, days?: number): Promise<AvailableDate[]>;
  /** Free slots on one local date (YYYY-MM-DD), starting after now. */
  findAvailableSlots(serviceId: string, date: string): Promise<AvailableSlot[]>;
  /** One slot with its service and whether it can be booked right now. */
  getSlot(slotId: string): Promise<SlotDetails>;
};
