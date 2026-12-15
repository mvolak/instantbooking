-- M5b: booking requests prepared by AI assistants (MCP) and confirmed by the
-- guest on the website.
--
-- An assistant can only *prepare* a request. It gets back a one-time link; the
-- guest opens it on this site, reviews the server-computed details and confirms.
-- Only that confirmation books, at most once, through the booking capability.
-- A pending request does not hold the slot.
--
-- The link token is stored only as a SHA-256 hash. The request id is a separate,
-- unguessable id the assistant can use to check the outcome.
--
-- As in M1, RLS is enabled with no policies and the Data API roles have no
-- access: everything is read and written server-side only.

create table public.booking_requests (
  id               uuid primary key default gen_random_uuid(),
  source           text not null check (source in ('mcp')),
  token_hash       bytea not null unique check (length(token_hash) = 32),
  slot_id          uuid not null references public.slots (id) on delete cascade,
  guest_name       text not null check (length(btrim(guest_name)) between 1 and 100),
  idempotency_key  text not null unique check (length(idempotency_key) between 16 and 128),
  status           text not null default 'pending'
                   check (status in ('pending', 'executing', 'confirmed', 'cancelled', 'expired', 'failed')),
  booking_id       uuid references public.bookings (id) on delete cascade,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  decided_at       timestamptz,
  constraint booking_requests_expiry check (expires_at > created_at),
  constraint booking_requests_booking check ((status = 'confirmed') = (booking_id is not null))
);

create index booking_requests_pending_expiry_idx on public.booking_requests (expires_at) where status = 'pending';

alter table public.booking_requests enable row level security;
revoke all on public.booking_requests from anon, authenticated;
