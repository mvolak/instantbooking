import type { Metadata } from "next";
import { BookingRequestReview } from "@/components/booking/BookingRequestReview";

export const metadata: Metadata = {
  title: "Confirm your booking — Motion Studio",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Where a guest confirms a booking their AI assistant prepared (M5b). The
 * one-time token is in the URL fragment, so it never reaches the server in a
 * page request; the client sends it only in a POST body.
 */
export default function BookingRequestPage() {
  return <BookingRequestReview />;
}
