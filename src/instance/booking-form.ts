import type { SlotDetails } from "@/domain/booking";

/**
 * Handoff mode: the same-site path of this site's booking form, prefilled with
 * a slot the assistant found. The booking widget on the home page reads
 * `service`, `date` and `slot` and preselects them; the guest then enters
 * their name and confirms there. Only ids and a date go into the URL, never
 * personal data or secrets.
 */
export function bookingFormPath(slot: SlotDetails): string {
  const params = new URLSearchParams({
    service: slot.serviceId,
    date: slot.startsAtLocal.slice(0, 10),
    slot: slot.id,
  });
  return `/?${params.toString()}#book`;
}
