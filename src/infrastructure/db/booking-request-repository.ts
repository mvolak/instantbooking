import type { Sql } from "postgres";

/**
 * Persistence for booking requests prepared by AI assistants (M5b) and
 * confirmed by the guest on the website. Booking itself always goes through the
 * booking capability.
 */

export type BookingRequestSource = "mcp";
export type BookingRequestStatus = "pending" | "executing" | "confirmed" | "cancelled" | "expired" | "failed";

export type BookingRequestRow = {
  id: string;
  slotId: string;
  guestName: string;
  idempotencyKey: string;
  status: BookingRequestStatus;
  bookingId: string | null;
  expiresAt: Date;
};

type Row = {
  id: string;
  slot_id: string;
  guest_name: string;
  idempotency_key: string;
  status: BookingRequestStatus;
  booking_id: string | null;
  expires_at: Date;
};

const toRow = (row: Row): BookingRequestRow => ({
  id: row.id,
  slotId: row.slot_id,
  guestName: row.guest_name,
  idempotencyKey: row.idempotency_key,
  status: row.status,
  bookingId: row.booking_id,
  expiresAt: row.expires_at,
});

export function createBookingRequestRepository(sql: Sql) {
  /** Marks a request expired if its time is up and it is still pending. */
  async function expireIfDue(where: { tokenHash?: Buffer; id?: string }, now: Date) {
    await sql`
      update public.booking_requests set status = 'expired', decided_at = ${now}
      where status = 'pending' and expires_at <= ${now}
        and ${where.tokenHash ? sql`token_hash = ${where.tokenHash}` : sql`id = ${where.id ?? null}`}
    `;
  }

  return {
    async create(input: {
      source: BookingRequestSource;
      tokenHash: Buffer;
      slotId: string;
      guestName: string;
      idempotencyKey: string;
      expiresAt: Date;
      now: Date;
    }): Promise<BookingRequestRow> {
      const [row] = await sql<Row[]>`
        insert into public.booking_requests
          (source, token_hash, slot_id, guest_name, idempotency_key, created_at, expires_at)
        values (${input.source}, ${input.tokenHash}, ${input.slotId}, ${input.guestName},
                ${input.idempotencyKey}, ${input.now}, ${input.expiresAt})
        returning id, slot_id, guest_name, idempotency_key, status, booking_id, expires_at
      `;
      return toRow(row);
    },

    async findByTokenHash(tokenHash: Buffer, now: Date): Promise<BookingRequestRow | null> {
      await expireIfDue({ tokenHash }, now);
      const [row] = await sql<Row[]>`
        select id, slot_id, guest_name, idempotency_key, status, booking_id, expires_at
        from public.booking_requests where token_hash = ${tokenHash}
      `;
      return row ? toRow(row) : null;
    },

    async findById(id: string, now: Date): Promise<BookingRequestRow | null> {
      await expireIfDue({ id }, now);
      const [row] = await sql<Row[]>`
        select id, slot_id, guest_name, idempotency_key, status, booking_id, expires_at
        from public.booking_requests where id = ${id}
      `;
      return row ? toRow(row) : null;
    },

    /** Atomically moves a live pending request to `executing`. Null if it is not claimable. */
    async claim(tokenHash: Buffer, now: Date): Promise<BookingRequestRow | null> {
      const [row] = await sql<Row[]>`
        update public.booking_requests set status = 'executing'
        where token_hash = ${tokenHash} and status = 'pending' and expires_at > ${now}
        returning id, slot_id, guest_name, idempotency_key, status, booking_id, expires_at
      `;
      return row ? toRow(row) : null;
    },

    async complete(id: string, bookingId: string, now: Date) {
      await sql`
        update public.booking_requests set status = 'confirmed', booking_id = ${bookingId}, decided_at = ${now}
        where id = ${id} and status = 'executing'
      `;
    },

    /** Ends an executing request (`failed`) or puts it back (`pending`) after an unexpected error. */
    async release(id: string, status: "failed" | "pending", now: Date) {
      await sql`
        update public.booking_requests
        set status = ${status}, decided_at = ${status === "failed" ? now : null}
        where id = ${id} and status = 'executing'
      `;
    },

    async cancel(tokenHash: Buffer, now: Date): Promise<boolean> {
      const rows = await sql`
        update public.booking_requests set status = 'cancelled', decided_at = ${now}
        where token_hash = ${tokenHash} and status = 'pending' and expires_at > ${now}
        returning id
      `;
      return rows.length === 1;
    },
  };
}

export type BookingRequestRepository = ReturnType<typeof createBookingRequestRepository>;
