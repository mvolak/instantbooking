/**
 * Pure state machine for the booking widget. All transitions live here so the
 * UI stays predictable and the flow can be reasoned about (and tested) without
 * rendering anything.
 */
import type { AvailableDate, AvailableSlot, Booking, Service } from "@/domain/booking";
import type { ApiError } from "@/lib/booking-client";

export type Loadable<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: ApiError };

/** A slot to preselect once it loads (e.g. handed over by the chat assistant). */
export type Preselection = { serviceId: string; date: string; slotId: string };

/** An idempotency key bound to one (slot, guest name) booking attempt. */
export type BookingAttempt = { key: string; slotId: string; guestName: string };

export type BookingFlowState = {
  services: Loadable<Service[]>;
  serviceId: string | null;
  dates: Loadable<AvailableDate[]> | null;
  date: string | null;
  slots: Loadable<AvailableSlot[]> | null;
  slotId: string | null;
  guestName: string;
  nameError: string | null;
  submit: { status: "idle" } | { status: "submitting" } | { status: "failed"; error: ApiError };
  /** Kept after a failed submission so a retry reuses the same idempotency key. */
  attempt: BookingAttempt | null;
  /** Informational message, e.g. "that time was just taken". */
  notice: string | null;
  confirmed: Booking | null;
  /** Incremented to (re)load services. */
  servicesRequest: number;
  /** Incremented to reload dates and slots for the current selection. */
  availabilityRequest: number;
  /** Pending preselection, applied step by step as services, dates and times load. */
  preselect: Preselection | null;
};

export type BookingFlowAction =
  | { type: "services/loaded"; services: Service[] }
  | { type: "services/failed"; error: ApiError }
  | { type: "services/retry" }
  | { type: "service/selected"; serviceId: string }
  | { type: "dates/loaded"; serviceId: string; dates: AvailableDate[] }
  | { type: "dates/failed"; serviceId: string; error: ApiError }
  | { type: "date/selected"; date: string }
  | { type: "slots/loaded"; date: string; slots: AvailableSlot[] }
  | { type: "slots/failed"; date: string; error: ApiError }
  | { type: "availability/refresh" }
  | { type: "slot/selected"; slotId: string }
  | { type: "guestName/changed"; value: string }
  | { type: "submit/invalid"; message: string }
  | { type: "submit/started"; attempt: BookingAttempt }
  | { type: "submit/succeeded"; booking: Booking }
  | { type: "submit/slotGone"; message: string }
  | { type: "submit/failed"; error: ApiError }
  | { type: "preselect/requested"; preselect: Preselection }
  | { type: "reset" };

export const initialBookingFlowState: BookingFlowState = {
  services: { status: "loading" },
  serviceId: null,
  dates: null,
  date: null,
  slots: null,
  slotId: null,
  guestName: "",
  nameError: null,
  submit: { status: "idle" },
  attempt: null,
  notice: null,
  confirmed: null,
  servicesRequest: 0,
  availabilityRequest: 0,
  preselect: null,
};

/** Reads `service`, `date` and `slot` from a query string; null unless all three are present. */
export function preselectionFromSearch(search: string): Preselection | null {
  const params = new URLSearchParams(search);
  const serviceId = params.get("service");
  const date = params.get("date");
  const slotId = params.get("slot");
  if (!serviceId || !slotId || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { serviceId, date, slotId };
}

const PRESELECT_GONE = "That time is no longer available. Please choose another.";

export function bookingFlowReducer(state: BookingFlowState, action: BookingFlowAction): BookingFlowState {
  switch (action.type) {
    case "preselect/requested": {
      const next = { ...state, preselect: action.preselect };
      if (state.services.status !== "ready") return next; // applied when services load
      if (!state.services.data.some((s) => s.id === action.preselect.serviceId)) {
        return { ...state, preselect: null, notice: PRESELECT_GONE };
      }
      return selectService(next, action.preselect.serviceId);
    }

    case "services/loaded": {
      const wanted = state.preselect?.serviceId;
      const preselectOk = !!wanted && action.services.some((s) => s.id === wanted);
      const keep = action.services.some((s) => s.id === state.serviceId);
      const serviceId = preselectOk ? wanted : keep ? state.serviceId : (action.services[0]?.id ?? null);
      const selected = selectService({ ...state, services: { status: "ready", data: action.services } }, serviceId);
      // A preselected service that is no longer offered: say so (selectService clears notices).
      return state.preselect && !preselectOk ? { ...selected, preselect: null, notice: PRESELECT_GONE } : selected;
    }
    case "services/failed":
      return { ...state, services: { status: "error", error: action.error } };
    case "services/retry":
      return { ...state, services: { status: "loading" }, servicesRequest: state.servicesRequest + 1 };

    case "service/selected":
      if (action.serviceId === state.serviceId) return state;
      return selectService({ ...state, preselect: null }, action.serviceId);

    case "dates/loaded": {
      if (action.serviceId !== state.serviceId) return state; // stale response
      // Keep the current date if it is still bookable, otherwise jump to the next day with availability.
      const pre = state.preselect?.serviceId === action.serviceId ? state.preselect : null;
      const preDate = pre ? action.dates.find((d) => d.date === pre.date && d.availableSlots > 0) : undefined;
      if (pre && !preDate) state = { ...state, preselect: null, notice: PRESELECT_GONE };
      const current = action.dates.find((d) => d.date === state.date && d.availableSlots > 0);
      const date = preDate?.date ?? current?.date ?? action.dates.find((d) => d.availableSlots > 0)?.date ?? null;
      return {
        ...state,
        dates: { status: "ready", data: action.dates },
        date,
        slots: date ? (date === state.date && state.slots ? state.slots : { status: "loading" }) : null,
        slotId: date === state.date ? state.slotId : null,
      };
    }
    case "dates/failed":
      if (action.serviceId !== state.serviceId) return state;
      return { ...state, dates: { status: "error", error: action.error }, date: null, slots: null, slotId: null };

    case "date/selected":
      if (action.date === state.date) return state;
      return { ...state, date: action.date, slots: { status: "loading" }, slotId: null, notice: null, preselect: null };

    case "slots/loaded": {
      if (action.date !== state.date) return state; // stale response for a previously selected date
      const pre = state.preselect?.date === action.date ? state.preselect : null;
      if (pre) {
        const found = action.slots.some((s) => s.id === pre.slotId);
        return {
          ...state,
          slots: { status: "ready", data: action.slots },
          slotId: found ? pre.slotId : null,
          preselect: null,
          notice: found ? null : PRESELECT_GONE,
        };
      }
      const slotStillFree = action.slots.some((s) => s.id === state.slotId);
      return { ...state, slots: { status: "ready", data: action.slots }, slotId: slotStillFree ? state.slotId : null };
    }
    case "slots/failed":
      if (action.date !== state.date) return state;
      return { ...state, slots: { status: "error", error: action.error } };

    case "availability/refresh":
      return {
        ...state,
        dates: state.serviceId ? { status: "loading" } : null,
        slots: state.date ? { status: "loading" } : null,
        availabilityRequest: state.availabilityRequest + 1,
      };

    case "slot/selected":
      return { ...state, slotId: action.slotId, notice: null, submit: { status: "idle" } };

    case "guestName/changed":
      return { ...state, guestName: action.value, nameError: null };

    case "submit/invalid":
      return { ...state, nameError: action.message, submit: { status: "idle" } };

    case "submit/started":
      return { ...state, attempt: action.attempt, submit: { status: "submitting" }, nameError: null, notice: null };

    case "submit/succeeded":
      return {
        ...state,
        confirmed: action.booking,
        attempt: null,
        submit: { status: "idle" },
        slotId: null,
      };

    case "submit/slotGone":
      // The slot is no longer bookable: drop it and the attempt, keep the name, reload availability.
      return bookingFlowReducer(
        { ...state, slotId: null, attempt: null, submit: { status: "idle" }, notice: action.message },
        { type: "availability/refresh" },
      );

    case "submit/failed":
      return {
        ...state,
        submit: { status: "failed", error: action.error },
        // A key the server rejected must not be reused; anything else may be retried safely with it.
        attempt: action.error.code === "IDEMPOTENCY_KEY_REUSED" ? null : state.attempt,
      };

    case "reset":
      return bookingFlowReducer(
        { ...state, confirmed: null, slotId: null, guestName: "", nameError: null, attempt: null, notice: null },
        { type: "availability/refresh" },
      );
  }
}

function selectService(state: BookingFlowState, serviceId: string | null): BookingFlowState {
  return {
    ...state,
    serviceId,
    dates: serviceId ? { status: "loading" } : null,
    date: null,
    slots: null,
    slotId: null,
    attempt: null,
    notice: null,
  };
}

/**
 * The idempotency key for submitting `slotId` + `guestName`: the existing
 * attempt's key when it is a retry of exactly the same request, else a new one.
 */
export function attemptFor(
  previous: BookingAttempt | null,
  slotId: string,
  guestName: string,
  newKey: () => string,
): BookingAttempt {
  if (previous && previous.slotId === slotId && previous.guestName === guestName) return previous;
  return { key: newKey(), slotId, guestName };
}
