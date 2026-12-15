// @vitest-environment jsdom
import "./setup";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookingRequestReview } from "@/components/booking/BookingRequestReview";

const TOKEN = "kLFTMPsh3eKeKrPJ6ASJy-riqYt0hXMmVB4T11KSAnQ";
const review = {
  serviceName: "Initial Consultation",
  providerName: "Eva Physio",
  date: "2026-12-15",
  dateLabel: "Tuesday 15 December 2026",
  startTime: "16:30",
  endTime: "17:00",
  timeZone: "Europe/Prague",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(confirmResult: unknown = { kind: "confirmed", reference: "AB12CD34", review, guestName: "Jana" }) {
  window.location.hash = TOKEN;
  const calls: { action: string; token: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push(body);
      if (body.action === "view") {
        return json(200, {
          data: { kind: "found", status: "pending", review, guestName: "Jana", expiresAt: "2026-12-14T21:42:00Z" },
        });
      }
      if (body.action === "confirm") return json(200, { data: confirmResult });
      return json(200, { data: { kind: "cancelled" } });
    }),
  );
  render(<BookingRequestReview />);
  return { calls, user: userEvent.setup() };
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("BookingRequestReview", () => {
  it("shows the prepared booking and books only when the guest presses Confirm", async () => {
    const { calls, user } = setup();
    expect(await screen.findByRole("heading", { name: "Confirm your booking" })).toBeTruthy();
    expect(screen.getByText("Tuesday 15 December 2026")).toBeTruthy();
    expect(calls).toEqual([{ action: "view", token: TOKEN }]);

    await user.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByRole("heading", { name: "You’re booked!" })).toBeTruthy();
    expect(screen.getByText("AB12CD34")).toBeTruthy();
    expect(calls.at(-1)).toEqual({ action: "confirm", token: TOKEN });
  });

  it("cancels", async () => {
    const { calls, user } = setup();
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/You cancelled this request/)).toBeTruthy();
    expect(calls.at(-1)).toEqual({ action: "cancel", token: TOKEN });
  });

  it("explains when the slot was taken meanwhile", async () => {
    const { user } = setup({ kind: "slot_unavailable" });
    await user.click(await screen.findByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByText(/Someone else just booked this time/)).toBeTruthy();
  });

  it("asks for the full link when the token is missing", async () => {
    render(<BookingRequestReview />);
    expect(await screen.findByText(/needs the full link/)).toBeTruthy();
  });
});
