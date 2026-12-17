import { describe, expect, it } from "vitest";
import type { BookingReadBackend } from "@/ai/backend";
import { bookingInstructions } from "@/ai/booking-instructions";
import { createHandoffTools, type BookingHandoffOutput } from "@/ai/booking-tools";
import { bookingFlowReducer, initialBookingFlowState, preselectionFromSearch } from "@/components/booking/booking-flow";
import { BookingError, type AvailableSlot, type Service, type SlotDetails } from "@/domain/booking";
import { bookingFormPath } from "@/instance/booking-form";
import { instance, readBookingMode, type InstanceConfig } from "@/instance/config";
import { isSameSitePath } from "@/lib/same-site-path";

const NOW = new Date("2030-01-08T09:00:00Z");
const TZ = "Europe/Prague";

/** A backend with non-UUID, encoded slot ids, as a site adapter might produce. */
const SLOT_ID = "svc-neurac~jana~2030-01-10T09:00";
const service: Service = { id: "svc-neurac", name: "Neurac", description: "", durationMinutes: 60, active: true };
const slot: AvailableSlot = {
  id: SLOT_ID,
  serviceId: "svc-neurac",
  providerId: "jana",
  providerName: "Jana",
  providerTimezone: TZ,
  startsAt: "2030-01-10T08:00:00.000Z",
  endsAt: "2030-01-10T09:00:00.000Z",
  startsAtLocal: "2030-01-10T09:00:00+01:00",
  endsAtLocal: "2030-01-10T10:00:00+01:00",
};

function fakeBackend(available = true): BookingReadBackend {
  return {
    listServices: async () => [service],
    findAvailableDates: async () => [{ date: "2030-01-10", availableSlots: 1 }],
    findAvailableSlots: async () => [slot],
    getSlot: async (slotId): Promise<SlotDetails> => {
      if (slotId !== SLOT_ID) throw new BookingError("SLOT_NOT_FOUND", "Slot not found");
      return { ...slot, serviceName: service.name, available };
    },
  };
}

const exec = { toolCallId: "call_1", messages: [], context: undefined } as never;

function handoffTools(backend = fakeBackend(), path = bookingFormPath) {
  return createHandoffTools({ backend, now: () => NOW, timeZone: TZ, horizonDays: 31, bookingFormPath: path }).tools;
}

describe("handoff tools", () => {
  it("offer the read tools and openBookingForm, but nothing that books or reads bookings", () => {
    expect(Object.keys(handoffTools()).sort()).toEqual(
      ["findAvailableDates", "findAvailableSlots", "listServices", "openBookingForm"].sort(),
    );
  });

  it("pass opaque (non-UUID) backend ids through the read tools", async () => {
    const result = await handoffTools().findAvailableSlots.execute!({ serviceId: "svc-neurac", date: "2030-01-10" }, exec);
    expect(result).toMatchObject({ status: "ok", slots: [{ slotId: SLOT_ID, startTime: "09:00", providerName: "Jana" }] });
  });

  it("hand a free slot over to the prefilled booking form", async () => {
    const output = (await handoffTools().openBookingForm.execute!({ slotId: SLOT_ID }, exec)) as BookingHandoffOutput;
    expect(output).toEqual({
      status: "handoff",
      review: {
        serviceName: "Neurac",
        providerName: "Jana",
        date: "2030-01-10",
        dateLabel: "Thursday 10 January 2030",
        startTime: "09:00",
        endTime: "10:00",
        timeZone: TZ,
      },
      formUrl: `/?${new URLSearchParams({ service: "svc-neurac", date: "2030-01-10", slot: SLOT_ID })}#book`,
    });
  });

  it("keep the form link away from the model", async () => {
    const tools = handoffTools();
    const output = (await tools.openBookingForm.execute!({ slotId: SLOT_ID }, exec)) as BookingHandoffOutput;
    const seen = await tools.openBookingForm.toModelOutput!({ toolCallId: "call_1", input: { slotId: SLOT_ID }, output });
    expect(JSON.stringify(seen)).not.toContain("formUrl");
    expect(JSON.stringify(seen)).not.toContain("/?service");
    expect(JSON.stringify(seen)).toContain("Nothing is booked yet");
  });

  it("report taken and unknown slots without a link", async () => {
    const taken = await handoffTools(fakeBackend(false)).openBookingForm.execute!({ slotId: SLOT_ID }, exec);
    expect(taken).toEqual({ status: "slot_unavailable", message: expect.stringContaining("Nothing was booked") });
    const unknown = await handoffTools().openBookingForm.execute!({ slotId: "no-such-slot" }, exec);
    expect(unknown).toEqual({ status: "slot_not_found", message: expect.stringContaining("Nothing was booked") });
  });

  it("refuse a form path that leaves the site", async () => {
    const tools = handoffTools(fakeBackend(), () => "https://evil.example/?x");
    await expect(tools.openBookingForm.execute!({ slotId: SLOT_ID }, exec)).rejects.toThrow(/same-site path/);
  });

  it("stop after the per-request tool call limit", async () => {
    const tools = handoffTools();
    for (let i = 0; i < 8; i++) await tools.listServices.execute!({}, exec);
    expect(await tools.openBookingForm.execute!({ slotId: SLOT_ID }, exec)).toMatchObject({ status: "limit_reached" });
  });
});

describe("same-site paths", () => {
  it("accept only paths on this site", () => {
    expect(isSameSitePath("/?service=a&slot=b#book")).toBe(true);
    expect(isSameSitePath("/rezervace?start=2030-01-10T09:00")).toBe(true);
    for (const bad of ["https://x.example/", "//x.example/", "/\\x.example", "javascript:alert(1)", "/a b", "/\"x", ""]) {
      expect(isSameSitePath(bad), bad).toBe(false);
    }
  });
});

describe("instance layer", () => {
  it("reads the booking mode from AI_BOOKING_MODE, falling back to the instance default", () => {
    expect(readBookingMode({ AI_BOOKING_MODE: "handoff" })).toBe("handoff");
    expect(readBookingMode({ AI_BOOKING_MODE: " In-Chat " })).toBe("in-chat");
    expect(readBookingMode({ AI_BOOKING_MODE: "something" })).toBe(instance.bookingMode);
    expect(readBookingMode({})).toBe(instance.bookingMode);
  });

  it("builds the assistant's introduction from the instance", () => {
    const clinic: InstanceConfig = {
      ...instance,
      name: "Redpoint Clinic",
      description: "a physiotherapy clinic in Hradec Králové",
      replyLanguage: "Czech",
      extraRules: ["- Never ask about symptoms or diagnoses."],
    };
    const text = bookingInstructions({ now: NOW, timeZone: TZ, instance: clinic });
    expect(text).toContain("booking assistant for Redpoint Clinic, a physiotherapy clinic in Hradec Králové");
    expect(text).toContain("Reply in Czech");
    expect(text).toContain("- Never ask about symptoms or diagnoses.");
    expect(text).not.toContain("Motion Studio");
  });

  it("gives handoff-mode web chats rules without in-chat booking", () => {
    const text = bookingInstructions({ now: NOW, timeZone: TZ, bookingMode: "handoff" });
    expect(text).toContain("call openBookingForm");
    expect(text).toContain("Never ask for or accept names, email addresses, phone numbers");
    expect(text).not.toContain("createBooking");
    expect(text).not.toContain("listMyBookings");
    // The default (in-chat) rules are unchanged.
    expect(bookingInstructions({ now: NOW, timeZone: TZ })).toContain("Call createBooking only after");
  });
});

describe("booking form preselection", () => {
  const pre = { serviceId: "svc-neurac", date: "2030-01-10", slotId: SLOT_ID };
  const services = [service, { ...service, id: "svc-other", name: "Other" }];

  it("reads service, date and slot from the query string", () => {
    expect(preselectionFromSearch(`?service=svc-neurac&date=2030-01-10&slot=${encodeURIComponent(SLOT_ID)}`)).toEqual(pre);
    expect(preselectionFromSearch("?service=a&slot=b")).toBeNull();
    expect(preselectionFromSearch("?service=a&date=tomorrow&slot=b")).toBeNull();
  });

  it("selects the service, date and slot as they load", () => {
    let state = bookingFlowReducer(initialBookingFlowState, { type: "preselect/requested", preselect: pre });
    state = bookingFlowReducer(state, { type: "services/loaded", services: [services[1], services[0]] });
    expect(state.serviceId).toBe("svc-neurac");
    state = bookingFlowReducer(state, {
      type: "dates/loaded",
      serviceId: "svc-neurac",
      dates: [
        { date: "2030-01-09", availableSlots: 3 },
        { date: "2030-01-10", availableSlots: 1 },
      ],
    });
    expect(state.date).toBe("2030-01-10");
    state = bookingFlowReducer(state, { type: "slots/loaded", date: "2030-01-10", slots: [slot] });
    expect(state.slotId).toBe(SLOT_ID);
    expect(state.preselect).toBeNull();
    expect(state.notice).toBeNull();
  });

  it("says so when the handed-over time is gone, and lets the guest choose", () => {
    let state = bookingFlowReducer(initialBookingFlowState, { type: "preselect/requested", preselect: pre });
    state = bookingFlowReducer(state, { type: "services/loaded", services });
    state = bookingFlowReducer(state, {
      type: "dates/loaded",
      serviceId: "svc-neurac",
      dates: [{ date: "2030-01-10", availableSlots: 2 }],
    });
    state = bookingFlowReducer(state, { type: "slots/loaded", date: "2030-01-10", slots: [{ ...slot, id: "other" }] });
    expect(state.slotId).toBeNull();
    expect(state.preselect).toBeNull();
    expect(state.notice).toMatch(/no longer available/);
  });

  it("drops a preselection for a service that is not offered", () => {
    let state = bookingFlowReducer(initialBookingFlowState, {
      type: "preselect/requested",
      preselect: { ...pre, serviceId: "gone" },
    });
    state = bookingFlowReducer(state, { type: "services/loaded", services });
    expect(state.serviceId).toBe("svc-neurac");
    expect(state.preselect).toBeNull();
    expect(state.notice).toMatch(/no longer available/);
  });

  it("lets the guest's own choice override a pending preselection", () => {
    let state = bookingFlowReducer(initialBookingFlowState, { type: "preselect/requested", preselect: pre });
    state = bookingFlowReducer(state, { type: "services/loaded", services });
    state = bookingFlowReducer(state, { type: "service/selected", serviceId: "svc-other" });
    expect(state.preselect).toBeNull();
  });
});
