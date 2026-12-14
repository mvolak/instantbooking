-- InstantBooking M5 — channel state (X) and Chat SDK state
--
-- Channel tables hold only what the X channel needs: bounded conversation
-- history, text-based booking approvals, per-principal booking access grants,
-- opt-outs and minimal event metadata (no message text). Booking rules stay in
-- the M1 tables and the booking capability.
--
-- As in M1, RLS is enabled with no policies and the Data API roles have no
-- access: everything is read and written server-side only.

-- ---------------------------------------------------------------------------
-- Channel principals: a verified external user on one channel (opt-out state).
-- ---------------------------------------------------------------------------
create table public.channel_principals (
  channel          text not null check (channel in ('x')),
  external_user_id text not null check (external_user_id ~ '^[0-9A-Za-z_-]{1,64}$'),
  opted_out_at     timestamptz,
  created_at       timestamptz not null default now(),
  primary key (channel, external_user_id)
);

-- ---------------------------------------------------------------------------
-- Inbound events: durable de-duplication and operational metadata.
-- Never stores message text or secrets.
-- ---------------------------------------------------------------------------
create table public.channel_events (
  channel          text not null check (channel in ('x')),
  event_id         text not null check (length(event_id) between 1 and 128),
  external_user_id text not null,
  kind             text not null check (kind in ('dm', 'mention')),
  outcome          text,
  received_at      timestamptz not null default now(),
  completed_at     timestamptz,
  primary key (channel, event_id)
);

create index channel_events_received_at_idx on public.channel_events (received_at);

-- ---------------------------------------------------------------------------
-- Conversations: bounded model-facing history per channel thread.
-- ---------------------------------------------------------------------------
create table public.channel_conversations (
  channel          text not null check (channel in ('x')),
  thread_id        text not null check (length(thread_id) between 1 and 200),
  external_user_id text not null,
  messages         jsonb not null default '[]'::jsonb check (jsonb_typeof(messages) = 'array'),
  updated_at       timestamptz not null default now(),
  primary key (channel, thread_id)
);

-- ---------------------------------------------------------------------------
-- Booking approvals: one prepared booking awaiting the guest's CONFIRM/CANCEL.
-- Bound to the verified sender, the thread, the exact slot and guest name, and
-- the inbound event that prepared it.
-- ---------------------------------------------------------------------------
create table public.channel_booking_approvals (
  id               uuid primary key default gen_random_uuid(),
  channel          text not null check (channel in ('x')),
  external_user_id text not null,
  thread_id        text not null,
  slot_id          uuid not null references public.slots (id) on delete cascade,
  guest_name       text not null check (length(btrim(guest_name)) between 1 and 100),
  request_event_id text not null,
  status           text not null default 'pending'
                   check (status in ('pending', 'executing', 'confirmed', 'cancelled', 'expired', 'superseded', 'failed')),
  booking_id       uuid references public.bookings (id) on delete cascade,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  decided_at       timestamptz,
  constraint channel_booking_approvals_expiry check (expires_at > created_at),
  constraint channel_booking_approvals_booking check ((status = 'confirmed') = (booking_id is not null))
);

-- At most one open approval per principal and thread.
create unique index channel_booking_approvals_one_open
  on public.channel_booking_approvals (channel, external_user_id, thread_id)
  where status in ('pending', 'executing');

-- ---------------------------------------------------------------------------
-- Booking grants: bookings a channel principal may look up. Holds the booking's
-- management token sealed (AES-256-GCM) with the server secret; it is only ever
-- opened server-side and passed to the booking capability.
-- ---------------------------------------------------------------------------
create table public.channel_booking_grants (
  channel          text not null check (channel in ('x')),
  external_user_id text not null,
  booking_id       uuid not null references public.bookings (id) on delete cascade,
  sealed_access    text not null,
  created_at       timestamptz not null default now(),
  primary key (channel, external_user_id, booking_id)
);

-- ---------------------------------------------------------------------------
-- Chat SDK state (@chat-adapter/state-pg): de-duplication, thread locks,
-- queues and the adapter's cache. Schema copied from the adapter's
-- `postgresSchemaStatements`; the app runs it with autoCreateSchema: false.
-- ---------------------------------------------------------------------------
create table public.chat_state_subscriptions (
  key_prefix text not null,
  thread_id  text not null,
  created_at timestamptz not null default now(),
  primary key (key_prefix, thread_id)
);

create table public.chat_state_locks (
  key_prefix text not null,
  thread_id  text not null,
  token      text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (key_prefix, thread_id)
);

create table public.chat_state_cache (
  key_prefix text not null,
  cache_key  text not null,
  value      text not null,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (key_prefix, cache_key)
);

create index chat_state_locks_expires_idx on public.chat_state_locks (expires_at);
create index chat_state_cache_expires_idx on public.chat_state_cache (expires_at);

create table public.chat_state_lists (
  key_prefix text not null,
  list_key   text not null,
  seq        bigserial not null,
  value      text not null,
  expires_at timestamptz,
  primary key (key_prefix, list_key, seq)
);

create index chat_state_lists_expires_idx on public.chat_state_lists (expires_at);

create table public.chat_state_queues (
  key_prefix text not null,
  thread_id  text not null,
  seq        bigserial not null,
  value      text not null,
  expires_at timestamptz not null,
  primary key (key_prefix, thread_id, seq)
);

create index chat_state_queues_expires_idx on public.chat_state_queues (expires_at);

-- ---------------------------------------------------------------------------
-- Lock down the Data API: server-side access only.
-- ---------------------------------------------------------------------------
alter table public.channel_principals enable row level security;
alter table public.channel_events enable row level security;
alter table public.channel_conversations enable row level security;
alter table public.channel_booking_approvals enable row level security;
alter table public.channel_booking_grants enable row level security;
alter table public.chat_state_subscriptions enable row level security;
alter table public.chat_state_locks enable row level security;
alter table public.chat_state_cache enable row level security;
alter table public.chat_state_lists enable row level security;
alter table public.chat_state_queues enable row level security;

revoke all on
  public.channel_principals, public.channel_events, public.channel_conversations,
  public.channel_booking_approvals, public.channel_booking_grants,
  public.chat_state_subscriptions, public.chat_state_locks, public.chat_state_cache,
  public.chat_state_lists, public.chat_state_queues
from anon, authenticated;
revoke all on sequence public.chat_state_lists_seq_seq, public.chat_state_queues_seq_seq from anon, authenticated;
