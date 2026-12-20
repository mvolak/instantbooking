-- InstantBooking M6.6a — Telegram joins the chat channels
--
-- The channel tables from M5 (20261112120000_channel_x.sql) only allowed
-- 'x'. Telegram uses the same tables and rules: bounded history, text-based
-- approvals, sealed booking grants, opt-outs and event metadata without
-- message text. Telegram user ids are positive integers, which the existing
-- external_user_id pattern already accepts.

alter table public.channel_principals drop constraint channel_principals_channel_check;
alter table public.channel_principals add constraint channel_principals_channel_check
  check (channel in ('x', 'telegram'));

alter table public.channel_events drop constraint channel_events_channel_check;
alter table public.channel_events add constraint channel_events_channel_check
  check (channel in ('x', 'telegram'));

alter table public.channel_conversations drop constraint channel_conversations_channel_check;
alter table public.channel_conversations add constraint channel_conversations_channel_check
  check (channel in ('x', 'telegram'));

alter table public.channel_booking_approvals drop constraint channel_booking_approvals_channel_check;
alter table public.channel_booking_approvals add constraint channel_booking_approvals_channel_check
  check (channel in ('x', 'telegram'));

alter table public.channel_booking_grants drop constraint channel_booking_grants_channel_check;
alter table public.channel_booking_grants add constraint channel_booking_grants_channel_check
  check (channel in ('x', 'telegram'));
