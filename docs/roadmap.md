# Roadmap: AI booking as a reusable component

Status as of 17 Dec 2026. M1–M5b are done and on `main` (see README). This document plans what comes next.

## Goal

The AI booking (web chat, generative UI, MCP for Claude/ChatGPT) becomes a **universal core** that a site adds as a component, plus a **thin customization layer** per site. The first site is **Redpoint Clinic**. More clinics or other businesses may follow later, but not soon.

## Key finding: Redpoint already has a full booking system

The Redpoint Clinic site is the repo `vojtavolak/redpoint-clinic` (local `C:\repo\vojta\redpoint-clinic`).

- Its booking system lives in `booking/` (alias `@booking/*`), served under `/rezervace` and `/rezervace/admin`.
- It started as a copy of `@redcord/booking` (`mvolak/redpoint`, local `C:\repo\redcord`). Since 12 Dec 2026 only the redpoint-clinic copy is developed; the redcord copy is frozen.
- On top of that copy, the redpoint-clinic repo adds a client register (MemberPro import), appointment import and export, clinic setup from Excel and academy registrations.
- It has a **demo** and a **production** Supabase database with real clinic data, plus a Vercel cron for the email outbox.

It already has:

- **Patient identity:** an email one-time code before booking, plus a management link with OTP for cancel and reschedule.
- **Staff roles** (`therapist`, `reception`, `admin`), enforced in the domain layer through an `Actor`. MFA is planned for staff.
- **Schedule:** therapists, working-hour rules, exceptions and blocks, services and which therapist offers them, computed availability.
- **Notifications:** confirmations, reminders and an email outbox with a worker or cron.
- **Rules:** terms versions, a cancellation cutoff, an audit log, idempotency and protection against double booking (62 integration tests).
- Its docs say this to future agents: "Call the typed functions in `src/domain/*` (they take an `Actor` and validate everything). Never execute raw SQL against booking tables."
- **Same stack** as this repo: Next 16.4.6, React 19.3.0, postgres 3.4.9, zod 4.6.7.
- **Real patient data in production:** all AI work is developed and tested against the demo database only.

Identity, roles, schedule and notifications therefore **already exist for Redpoint** and must not be rebuilt. The AI component adds a new front door to the same booking system.

## Principle: coexistence without double booking

The existing form and the AI booking run side by side **on one booking backend**: the Redpoint database, reached through the `@booking/*` domain functions inside the redpoint-clinic deployment. There is never a second calendar.

## How the two repos work together

- **instantbooking is upstream for the AI core.** The core is developed and tested here against its own demo booking backend.
- **redpoint-clinic is the consumer.** It gets an `ai/` folder copied from this repo (alias `@ai/*`), the same way `booking/` came from redcord:
  - its README records the upstream commit and lists every local difference;
  - it adds the Redpoint adapter and the Czech instance config.
- **No direct connection between the two deployments.** instantbooking never connects to Redpoint's database or calls its API. The AI runs inside the Redpoint deployment and calls the booking domain functions in-process.
- **Later:** once there is a second consumer, the copied core becomes a versioned package.

The Redpoint site stays as it is. The AI is added surgically, as a new component and new routes, on separate branches.

## Architecture

```
AI core (from this repo)                     per-site layer
─────────────────────────────                ─────────────────────────────
agent loop, instructions template            instance config: name, language,
tools (list services, dates, slots,          time zone, persona, contact,
  prepare booking)                           links, branding tokens
generative UI (json-render) + chat UI        backend adapter  ──►  booking system
MCP server + llms.txt                          · instantbooking DB (this repo)
security: no tokens to the LLM,                · @booking/* (redpoint-clinic)
  server-side approval, rate limits
```

The AI core depends only on a **backend port**:

- `listServices`
- `listProviders`
- `findAvailableDates`
- `findAvailableSlots`
- `describeSlot`
- `completeBooking` (one of two modes, below)

**Commit modes:**

1. **In-chat booking** (the current instantbooking behaviour): the guest approves in the chat, and the server creates the booking.
2. **Handoff to the site's booking flow:** the AI finds and explains options, then opens the site's existing booking form prefilled with service, therapist and time. Email OTP, terms, contact details and confirmation stay in the proven existing flow.

**Recommended for Redpoint v1: handoff.** It is read-only towards the booking system, reuses identity, GDPR consent and notifications as they are, and can't create anything the form could not. In-chat booking or an OTP inside the chat can come later.

## Milestones

### M6: AI component for Redpoint (v1, handoff) ✅

Done on 2026-12-20 apart from the optional 6.4, which is deferred. Nothing is merged or live for real patients yet: the work sits on instantbooking `m6-ai-component` and redpoint-clinic `feature/ai-booking`, and goes live only after the shared prerequisites below.

| # | Task | Where |
|---|---|---|
| 6.1 ✅ | **Make the core portable** (done, branch `m6-ai-component`): a backend port, instance config (name, language, time zone, persona, contact, links), and the handoff commit mode. The current instantbooking behaviour keeps passing all tests. | instantbooking, branch `m6-ai-component` |
| 6.2 ✅ | **Redpoint adapter** (done, redpoint-clinic `feature/ai-booking`): core copied into `ai/` (from `377b1da`, diff table in `ai/README.md`), port implemented on the public `@booking/*` domain functions with no actor, Czech date labels, slug ids, wizard link `/rezervace?service=&therapist=&start=`. Read-only; smoke-tested on the local seeded DB. | redpoint-clinic, branch `feature/ai-booking` |
| 6.3 ✅ | **Embed** (done, redpoint-clinic `5e70f13`): a collapsible "Najít termín s asistentem (beta)" chat panel on `/rezervace`, `/api/rezervace/ai/chat` (same-origin check, DB-backed per-IP and global daily rate limits, validated history, read tools plus handoff only), the wizard accepting a preselected time (`?service=&therapist=&start=`), Czech persona and texts, booking-path security headers on the new route. Off unless `AI_BOOKING_ENABLED=true` and a model key are set. | redpoint-clinic, same branch |
| 6.4 ⏸ | **MCP for Redpoint** (optional in v1, deferred): `/api/mcp` and `llms.txt` with the same read tools and a handoff link. | redpoint-clinic, same branch |
| 6.5 ✅ | **Staging deployment** (done): https://redpoint-ai-staging.vercel.app, Vercel project `mvolaks-projects/redpoint-ai-staging` deployed via the CLI from a worktree of `feature/ai-booking` (`5e70f13`), kept apart from the live clinic project. A separate EU Supabase project with synthetic seed data; Anthropic key; SMTP via Resend with all mail redirected; per-IP rate limits in the database; `noindex`. Hobby plan: the outbox cron runs daily (staging-only `vercel.json` edit). Verified live: chat → services → slots → handoff link, origin check 403. Staff logins linked (admin, reception, therapist) and a staff-only **Docs** admin section with the booking guide (`e09db53`, `f376582`). | Vercel |

### M6.6: Messaging channels for Redpoint

Besides the website, patients find a slot through a chat app. The same agent, rules and handoff flow apply: the bot replies with the prefilled `/rezervace?...` link, and the patient confirms in the existing form with the email code. The channels use the Vercel Chat SDK adapters already used for X (M5).

| # | Task | Where |
|---|---|---|
| 6.6a ✅ | **Generic channel layer + Telegram** (done, branch `m6-ai-component`; tested against a fake Bot API, live bot test pending): a shared private-chat flow for every messaging channel (opt-out, rate limits, history, server-checked CONFIRM, and in handoff mode a server-built booking-form link); X uses it unchanged. Telegram adapter with webhook (secret token) and local polling, private chats only, `channel_*` tables widened to `telegram`. Guide: `docs/telegram-setup.md`. | instantbooking |
| 6.6b | **Redpoint adoption:** copy the channel layer into `ai/`, Czech fixed replies, channel tables in Redpoint's database, webhook routes off by default. | redpoint-clinic, `feature/ai-booking` |
| 6.6c | **Telegram bot on staging**, limited to testers with `TELEGRAM_ALLOWED_USER_IDS`. | Vercel staging |
| 6.6d | **WhatsApp** (Cloud API adapter): first with Meta's test number on staging, then the clinic's own number once business verification is done. The clinic's prerequisites run in parallel: `docs/whatsapp-prerequisites.md`. | instantbooking, then redpoint-clinic |

Later: Messenger/Instagram (same Meta portfolio), SMS. Teams belongs to staff (M7/M8).

**Shared prerequisites for real patients:** these belong to the Redpoint booking itself, regardless of the AI. They are already its listed open decisions:

- the real catalogue, therapists and hours;
- a hosted database;
- SMTP with a verified sender domain;
- Supabase Auth with MFA for staff;
- the privacy notice and retention rules, plus a data processing agreement with Anthropic (the AI sees chat text).

### M7: Staff and roles in the AI

The AI acts for signed-in staff (reception and admin) through the existing staff session and `Actor`. The roles stay enforced by `@booking`, never by the model.

### M8: AI reception console

An intent-driven UI for staff, for example "move Mrs. Nováková to Friday morning" or "who's coming tomorrow?". Generated UI cards, and every change confirmed and checked on the server.

### M9: Beyond

- MCP Apps widgets inside Claude and ChatGPT, and a staff MCP connector with OAuth sign-in.
- SMS notifications. Phone numbers are already collected by Redpoint.
- Extracting the AI core as a versioned package once there is a second site. Until then, the Redpoint integration takes a copy of the core with the adapter.
- Multi-tenant hosting (one database for many sites), only if several businesses need it.

## Constraints carried forward

The security rules from M2–M5 apply unchanged:

- no management tokens or access secrets in prompts, tool results or generated UI;
- the LLM never decides authorization;
- no global search by name or booking reference;
- secrets are never logged or committed.

For Redpoint, also:

- the AI must not ask about symptoms or diagnoses (health data);
- patients' personal details are entered only in the existing form.
