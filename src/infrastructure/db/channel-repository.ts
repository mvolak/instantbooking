import type { Sql } from "postgres";
import type { ModelMessage } from "ai";

/**
 * Persistence for chat channels (X, Telegram). Conversation history, text-based
 * booking approvals, booking access grants, opt-outs and event metadata.
 * Booking itself always goes through the booking capability.
 */

export type ChannelName = "x" | "telegram";
export type EventKind = "dm" | "mention";

/** Who an approval or grant belongs to: a verified sender in one thread. */
export type ApprovalOwner = { channel: ChannelName; externalUserId: string; threadId: string };

export type ApprovalRow = {
  id: string;
  slotId: string;
  guestName: string;
  requestEventId: string;
  expiresAt: Date;
};

export type PrepareApprovalResult = { kind: "prepared"; approval: ApprovalRow } | { kind: "busy" };

export function createChannelRepository(sql: Sql) {
  return {
    /** Records an inbound event once. False when it was already seen (a retry or duplicate). */
    async recordEvent(e: { channel: ChannelName; eventId: string; externalUserId: string; kind: EventKind }) {
      const rows = await sql`
        insert into public.channel_events (channel, event_id, external_user_id, kind)
        values (${e.channel}, ${e.eventId}, ${e.externalUserId}, ${e.kind})
        on conflict (channel, event_id) do nothing
        returning event_id
      `;
      return rows.length === 1;
    },

    async completeEvent(channel: ChannelName, eventId: string, outcome: string) {
      await sql`
        update public.channel_events set outcome = ${outcome}, completed_at = now()
        where channel = ${channel} and event_id = ${eventId}
      `;
    },

    async isOptedOut(channel: ChannelName, externalUserId: string): Promise<boolean> {
      const rows = await sql`
        select 1 from public.channel_principals
        where channel = ${channel} and external_user_id = ${externalUserId} and opted_out_at is not null
      `;
      return rows.length > 0;
    },

    async setOptedOut(channel: ChannelName, externalUserId: string, optedOut: boolean) {
      await sql`
        insert into public.channel_principals (channel, external_user_id, opted_out_at)
        values (${channel}, ${externalUserId}, ${optedOut ? sql`now()` : null})
        on conflict (channel, external_user_id)
        do update set opted_out_at = excluded.opted_out_at
      `;
    },

    async loadConversation(channel: ChannelName, threadId: string): Promise<ModelMessage[]> {
      const rows = await sql<{ messages: ModelMessage[] }[]>`
        select messages from public.channel_conversations where channel = ${channel} and thread_id = ${threadId}
      `;
      return rows[0]?.messages ?? [];
    },

    async saveConversation(owner: ApprovalOwner, messages: ModelMessage[]) {
      await sql`
        insert into public.channel_conversations (channel, thread_id, external_user_id, messages, updated_at)
        values (${owner.channel}, ${owner.threadId}, ${owner.externalUserId}, ${sql.json(messages as never)}, now())
        on conflict (channel, thread_id)
        do update set messages = excluded.messages, updated_at = now()
      `;
    },

    /**
     * Stores a new pending approval, superseding an earlier pending one of the
     * same owner (details changed, so a fresh CONFIRM is required). Returns
     * `busy` while an earlier approval is being executed.
     */
    async prepareApproval(
      owner: ApprovalOwner,
      input: { slotId: string; guestName: string; requestEventId: string; now: Date; ttlMs: number },
    ): Promise<PrepareApprovalResult> {
      try {
        return await sql.begin(async (tx) => {
          await tx`
            update public.channel_booking_approvals
            set status = 'superseded', decided_at = ${input.now}
            where channel = ${owner.channel} and external_user_id = ${owner.externalUserId}
              and thread_id = ${owner.threadId} and status = 'pending'
          `;
          const expiresAt = new Date(input.now.getTime() + input.ttlMs);
          const [row] = await tx<{ id: string }[]>`
            insert into public.channel_booking_approvals
              (channel, external_user_id, thread_id, slot_id, guest_name, request_event_id, created_at, expires_at)
            values (${owner.channel}, ${owner.externalUserId}, ${owner.threadId}, ${input.slotId},
                    ${input.guestName}, ${input.requestEventId}, ${input.now}, ${expiresAt})
            returning id
          `;
          return {
            kind: "prepared" as const,
            approval: {
              id: row.id,
              slotId: input.slotId,
              guestName: input.guestName,
              requestEventId: input.requestEventId,
              expiresAt,
            },
          };
        });
      } catch (error) {
        if (isUniqueViolation(error)) return { kind: "busy" };
        throw error;
      }
    },

    /** Marks this owner's pending approvals that are past their expiry. Returns how many. */
    async expirePending(owner: ApprovalOwner, now: Date): Promise<number> {
      const rows = await sql`
        update public.channel_booking_approvals
        set status = 'expired', decided_at = ${now}
        where channel = ${owner.channel} and external_user_id = ${owner.externalUserId}
          and thread_id = ${owner.threadId} and status = 'pending' and expires_at <= ${now}
        returning id
      `;
      return rows.length;
    },

    /**
     * Atomically takes this owner's valid pending approval for execution. Only
     * one caller can win: concurrent or repeated confirmations get null.
     */
    async claimPending(owner: ApprovalOwner, now: Date): Promise<ApprovalRow | null> {
      const rows = await sql<
        { id: string; slot_id: string; guest_name: string; request_event_id: string; expires_at: Date }[]
      >`
        update public.channel_booking_approvals
        set status = 'executing'
        where id = (
          select id from public.channel_booking_approvals
          where channel = ${owner.channel} and external_user_id = ${owner.externalUserId}
            and thread_id = ${owner.threadId} and status = 'pending' and expires_at > ${now}
          order by created_at desc
          limit 1
          for update skip locked
        ) and status = 'pending'
        returning id, slot_id, guest_name, request_event_id, expires_at
      `;
      const row = rows[0];
      return row
        ? {
            id: row.id,
            slotId: row.slot_id,
            guestName: row.guest_name,
            requestEventId: row.request_event_id,
            expiresAt: row.expires_at,
          }
        : null;
    },

    /** Records the booking and grants this principal access to it, atomically. */
    async completeApproval(
      owner: ApprovalOwner,
      approvalId: string,
      booking: { bookingId: string; sealedAccess: string; now: Date },
    ) {
      await sql.begin(async (tx) => {
        await tx`
          update public.channel_booking_approvals
          set status = 'confirmed', booking_id = ${booking.bookingId}, decided_at = ${booking.now}
          where id = ${approvalId} and status = 'executing'
        `;
        await tx`
          insert into public.channel_booking_grants (channel, external_user_id, booking_id, sealed_access)
          values (${owner.channel}, ${owner.externalUserId}, ${booking.bookingId}, ${booking.sealedAccess})
          on conflict (channel, external_user_id, booking_id) do update set sealed_access = excluded.sealed_access
        `;
      });
    },

    async finishApproval(approvalId: string, status: "failed" | "pending", now: Date) {
      await sql`
        update public.channel_booking_approvals
        set status = ${status}, decided_at = ${status === "pending" ? null : now}
        where id = ${approvalId} and status = 'executing'
      `;
    },

    /** Cancels this owner's pending approval. False when there was none. */
    async cancelPending(owner: ApprovalOwner, now: Date): Promise<boolean> {
      const rows = await sql`
        update public.channel_booking_approvals
        set status = 'cancelled', decided_at = ${now}
        where channel = ${owner.channel} and external_user_id = ${owner.externalUserId}
          and thread_id = ${owner.threadId} and status = 'pending' and expires_at > ${now}
        returning id
      `;
      return rows.length > 0;
    },

    /** Sealed credentials of the bookings granted to this principal, newest first. */
    async listGrants(channel: ChannelName, externalUserId: string, limit = 10): Promise<string[]> {
      const rows = await sql<{ sealed_access: string }[]>`
        select sealed_access from public.channel_booking_grants
        where channel = ${channel} and external_user_id = ${externalUserId}
        order by created_at desc
        limit ${limit}
      `;
      return rows.map((r) => r.sealed_access);
    },
  };
}

export type ChannelRepository = ReturnType<typeof createChannelRepository>;

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}
