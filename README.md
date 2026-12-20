# InstantBooking

**Booking in Action.** A small, capability-native booking engine: one deterministic
booking capability, independent of the interfaces that will expose it (web, AI
conversations, generative UI, X, Microsoft Teams, …).

Milestones so far:

- **M1 — Foundation & Booking Engine:** persistence, the booking operations, a REST API and tests.
- **M2 — Content + Actionable Landing Page:** a landing page for the fictional
  *Motion Studio*. The page itself is the booking interface, built on the M1 REST API.
- **M3 — Conversational Booking Agent:** a chat panel on the landing page. An AI
  agent (Vercel AI SDK + AI Gateway) finds services and real availability in
  natural language and books through the same capability, only after the guest
  approves a server-validated booking card.
- **M4 — Generative UI:** the agent composes interactive UI inside its replies
  (json-render): availability pickers, day comparisons, booking lists. It picks
  the structure; every time, date and booking shown is bound to real tool
  results, and booking still goes through the signed M3 approval.
- **M5 — X Distribution:** the same agent and capability over X (Vercel Chat
  SDK + the official X adapter). Guests book in DMs and confirm by replying
  CONFIRM, which the server checks. Public mentions get read-only answers. Off by
  default; a local simulator exercises the whole path without X credentials.
- **M5b — AI-native (MCP):** the studio as an MCP server at `/api/mcp`, so any
  MCP-capable assistant (Claude, ChatGPT, Cursor, …) can check services and
  availability and *prepare* a booking. Only the guest's own confirmation on
  the website (`/booking-request`) books. No model runs on our side and no X
  account is involved. Plus `/llms.txt`. Guide: [`docs/ai-assistants.md`](docs/ai-assistants.md).

There is no customer authentication yet; X users are identified only by their
verified X account.

## Stack

Node.js 24 · TypeScript (strict) · Next.js 16 App Router · React 19 · Tailwind CSS 4 ·
lucide-react · Supabase PostgreSQL · [postgres.js](https://github.com/porsager/postgres) · Zod 4 ·
Vercel AI SDK 7 (`ai`, `@ai-sdk/react`) via Vercel AI Gateway, or the Anthropic API directly (`@ai-sdk/anthropic`) ·
json-render 0.22 (`@json-render/core`, `@json-render/react`) ·
Chat SDK 4.44 (`chat`, `@chat-adapter/x`, `@chat-adapter/state-pg`) ·
MCP (`mcp-handler` 2, `@modelcontextprotocol/server` 2) ·
Vitest + React Testing Library · Playwright

## Architecture

```text
src/
├── domain/booking/          # The capability. No Next.js, no SQL, no channel code.
│   ├── capability.ts        #   listServices · findAvailableDates · findAvailableSlots
│   │                        #   · getSlot · createBooking · getBooking
│   ├── types.ts             #   entities + BookingRepository port
│   ├── errors.ts            #   BookingError with channel-neutral codes
│   ├── tokens.ts            #   management token generation / hashing
│   └── time.ts              #   UTC → provider-local ISO 8601
├── schemas/booking.ts       # Zod input schemas shared by domain and adapters
├── infrastructure/
│   ├── db/client.ts         # server-only Postgres pool (DATABASE_URL)
│   ├── db/booking-repository.ts  # SQL implementation of the port
│   └── booking-capability.ts     # production wiring (repo + system clock)
├── instance/                # Per-site layer: name, language, time zone, booking mode,
│   ├── config.ts            #   assistant rules (the AI core reads these, never hardcodes them)
│   └── booking-form.ts      #   prefilled booking-form path for handoff mode
├── ai/                      # Conversational adapter (M3) → capability
│   ├── backend.ts           #   BookingReadBackend: the port a site adapter implements
│   ├── booking-tools.ts     #   AI SDK tools, approval policy, input refinement
│   ├── booking-agent.ts     #   streamText turn → UI message stream
│   ├── channel-agent.ts     #   generateText turn for message channels (X, Telegram), same tools/rules
│   ├── booking-instructions.ts  # system prompt with an authoritative calendar, per channel
│   ├── chat-handler.ts      #   POST /api/chat: config, rate limit, validation, bounds
│   ├── secrets.ts           #   approval signing, idempotency keys, sealed credentials
│   └── calendar.ts · config.ts · rate-limit.ts
├── genui/                   # Generative UI (M4)
│   ├── catalog.ts           #   component + action contracts (Zod), no React
│   ├── validation.ts        #   patch/spec validation, UI blocks, server stream filter
│   ├── prompt.ts            #   generation rules for the model
│   ├── stream.ts            #   json-render inline transform + validation for the UI stream
│   ├── data-parts.ts        #   spec / uiNotice / slotSelection message parts
│   ├── booking-data.ts      #   authoritative data index built from tool results
│   ├── actions.ts           #   trusted handlers for the action allowlist
│   ├── registry.tsx         #   React implementations of the catalog
│   └── renderer.tsx         #   validated rendering with error containment
├── assistants/              # AI assistants over MCP (M5b)
│   ├── mcp-server.ts        #   tools + instructions (reuses the chat's booking tools)
│   ├── booking-requests.ts  #   prepare → guest confirms on the website, once
│   └── runtime.ts           #   wiring, rate limits, link origin, MCP_SERVER switch
├── channels/                # Chat channels (M5, M6.6a)
│   ├── principal.ts         #   ChannelPrincipal: verified external user
│   ├── booking-approvals.ts #   server-enforced CONFIRM/CANCEL state machine
│   ├── dm-conversation.ts   #   shared private-chat policy: opt-out, limits, history, CONFIRM, handoff link
│   ├── text-format.ts       #   plain-text replies and fixed messages (translatable)
│   ├── channel-runtime.ts   #   shared production wiring (model, capability, state, origin)
│   ├── telegram/            #   Telegram: config (off / polling / webhook), bot, runtime
│   └── x/
│       ├── config.ts        #   X_CHANNEL_MODE off / simulator / live
│       ├── bot.ts           #   Chat SDK + official X adapter wiring
│       ├── conversation.ts  #   shared DM flow + X-only public mentions
│       ├── format.ts        #   plain-text X presentation
│       ├── runtime.ts       #   production wiring (Postgres state, capability, model)
│       └── simulator/       #   signed event builders, fake X API, dev simulator
├── infrastructure/db/channel-repository.ts  # conversations, approvals, grants, events
├── app/api/                 # REST adapter: thin Route Handlers → capability (+ /api/chat,
│                            # /api/webhooks/x, /api/webhooks/telegram, /api/dev/x-sim in simulator mode)
├── app/page.tsx             # landing page (static content + booking widget)
├── lib/booking-client.ts    # typed, framework-free client for the REST API
└── components/
    ├── landing/             # SiteHeader, LandingHero, ChatSection, HowItWorks, AboutStudio, SiteFooter
    ├── chat/                # BookingChat (useChat), BookingApproval, ToolActivity
    └── booking/             # BookingWidget, ServiceCard, DateSelector, AvailableSlots,
                             # GuestDetails, BookingConfirmation; booking-flow.ts = state machine
supabase/
├── migrations/              # schema, constraints, demo seed function
└── seed.sql                 # fixed, deterministic seed window
scripts/seed-demo.mts        # refresh demo data for upcoming dates
tests/
├── unit/                    # tokens, schemas, time, API client (no DB)
├── integration/             # real PostgreSQL: capability, concurrency, constraints, API,
│                            # agent (mock LLM + real DB), /api/chat handler
└── components/              # React Testing Library (jsdom) against a fake API / fake chat stream
e2e/                         # Playwright smoke tests (real build + real DB, desktop + mobile)
```

Every adapter (REST, AI tools, the X channel, a future Teams bot) calls the same `BookingCapability`
from `getBookingCapability()` and maps `BookingError.code` to its own medium,
as `src/app/api/_lib/http.ts` does for HTTP.

### Consistency is enforced by PostgreSQL

| Guarantee | Mechanism |
|---|---|
| No double booking | partial unique index `bookings_one_confirmed_per_slot` on `bookings(slot_id) WHERE status = 'confirmed'` |
| No overlapping slots per provider | GiST exclusion constraint `slots_no_overlap_per_provider` (`provider_id =`, `tstzrange(starts_at, ends_at) &&`, active slots only) |
| One booking per idempotency key | unique `bookings(idempotency_key_hash)` |
| Atomic booking | a single `INSERT … SELECT` checks availability (slot, service, provider active; slot in the future) and inserts in one statement; unique violations are mapped to `409` |
| Valid data | FKs, `CHECK`s (status, `ends_at > starts_at`, hash format, name lengths), timezone validation trigger |
| No Data API exposure | RLS enabled with no policies, privileges revoked from `anon`/`authenticated`; the app connects server-side only |

### Management tokens and idempotent retries

- `createBooking` generates a 256-bit random token (base64url, 43 chars). Only
  its SHA-256 hash is stored; the token is returned **once**, to the caller.
- Every create request carries a client-generated `Idempotency-Key` (use a UUID v4,
  at least 16 characters). It is stored only as a SHA-256 hash.
- **Retrying** with the same key and the same payload (`slotId`, `guestName`)
  returns the same booking with HTTP `200`, header `Idempotent-Replayed: true`,
  and a **new** management token. The previous token stops working. Because the
  original token can't be recovered from its hash, the token is replaced
  instead of the retry silently returning a booking nobody can access. Only the
  holder of the secret idempotency key can trigger this, and that is the
  original caller.
- Reusing a key with a different payload gives `409 IDEMPOTENCY_KEY_REUSED`.
- If several retries race, each response carries a different token and only the
  most recently issued one is valid. Clients should keep the token from the
  last response they received.

## Getting started (from scratch)

### Prerequisites

- Node.js 24 (`.nvmrc`). Node 22.18+ also works.
- Docker Desktop, running (for the local Supabase stack)
- npm

### 1. Install and configure

```bash
npm install
cp .env.example .env.local
```

### 2. Start Supabase, apply migrations, seed

```bash
npm run db:start      # starts local Supabase; first run applies migrations + seed.sql
npm run db:reset      # (any time) drop, re-apply all migrations, re-run seed.sql
npm run db:seed:demo  # add demo slots for the next ten working days
```

Local ports are moved to the **553xx** range (`supabase/config.toml`) so this
project can run alongside other local Supabase projects that use the defaults:

| Service | URL |
|---|---|
| Postgres | `postgresql://postgres:postgres@127.0.0.1:55322/postgres` |
| Studio | http://127.0.0.1:55323 |
| API gateway (unused by the app) | http://127.0.0.1:55321 |

### 3. Run

```bash
npm run dev           # http://localhost:3000
curl http://localhost:3000/api/health
```

### Hosted Supabase (optional)

```bash
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push            # apply migrations
npm run db:seed:demo            # with DATABASE_URL pointing at the hosted DB
```

Set `DATABASE_URL` to the **Transaction pooler** string from *Project → Connect*.
The client already uses `prepare: false`, which the pooler requires.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string. Server-side only, never prefix with `NEXT_PUBLIC_`. |
| `DATABASE_POOL_MAX` | no | Max pool connections (default `10`). |
| `TEST_DATABASE_URL` | no | Database for `npm test` (defaults to `DATABASE_URL`, then local Supabase). Tests create and delete their own rows, but **never point it at production**. |

| `ANTHROPIC_API_KEY` | for chat (or the gateway) | Anthropic API key. When set, the chat calls Anthropic directly instead of the gateway. |
| `AI_GATEWAY_API_KEY` | for chat (or Anthropic) | Vercel AI Gateway key. On Vercel the deployment's OIDC token works instead. Ignored when `ANTHROPIC_API_KEY` is set. |
| `CHAT_SIGNING_SECRET` | for chat | ≥ 32 random chars (`openssl rand -base64 32`). Signs booking approvals, derives idempotency keys and seals booking credentials. Same value on every instance; rotating it invalidates pending approvals. |
| `BOOKING_AI_MODEL` | no | Model id (default `anthropic/claude-haiku-5.5` on the gateway, `claude-haiku-5-5` on Anthropic; an economical tool-capable model). With `ANTHROPIC_API_KEY`, the gateway form `anthropic/…` is translated. |
| `AI_BOOKING_MODE` | no | `in-chat` (default: the guest approves in a card and the chat books) or `handoff` (the chat only finds a slot and opens the booking form prefilled with it). Overrides `bookingMode` in `src/instance/config.ts`. |

The X channel (M5) adds `X_CHANNEL_MODE`, `X_PUBLIC_REPLIES` and, for live mode,
the X credentials; see [`docs/x-setup.md`](docs/x-setup.md) and `.env.example`.

The MCP endpoint (M5b) needs no secrets. `MCP_SERVER=off` disables it, and
`PUBLIC_SITE_URL` (recommended in production) fixes the origin used in
confirmation links; otherwise the request's public origin is used.

The app doesn't need Supabase API keys (anon/service role), because it talks to
Postgres directly. Without the two chat variables the chat panel answers
"not available" and everything else works as before. All of these are
server-side only; none is sent to the browser.

## Seed data

`supabase/seed.sql` calls `internal.seed_demo_data('2026-03-23')`, which creates:

- Provider **Motion Studio** (`11111111-1111-4111-8111-111111111111`), timezone `Europe/Prague`
- Service **Initial Physiotherapy Consultation**, 30 min (`22222222-2222-4222-8222-222222222222`)
- 10 working days × 14 slots (09:00–12:00 and 13:00–17:00 local), **Mon 2026-03-23 – Fri 2026-04-03**
- 6 occupied slots

The fixed window spans the CET→CEST switch (29 March 2026) and is what the tests
assert against. Its dates are in the past, so the live API (real clock) doesn't
offer them. For demos, `npm run db:seed:demo [-- YYYY-MM-DD]` generates the same
pattern starting tomorrow (Prague time) or on the given date.

All ids are derived deterministically and inserts tolerate conflicts, so both
seeds can be re-run any number of times without creating duplicates. (Demo
bookings' tokens are `seed-token-<bookingId>`. That's demo data only.)

[`docs/admin-queries.sql`](docs/admin-queries.sql) has everyday admin queries
for the Supabase Studio SQL editor: list bookings, today's schedule, find or
cancel by reference, and delete everything except the seed bookings.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` | `next typegen` + `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | all tests (unit + integration; needs the database) |
| `npm run test:unit` | unit tests only (no database) |
| `npm run test:integration` | real-PostgreSQL tests |
| `npm run test:fresh` | rebuild the local DB from migrations + seed, run all tests, re-add demo data |
| `npm run test:e2e` | refresh demo data, build, run Playwright on desktop + mobile (first time: `npx playwright install chromium`) |
| `npm run check` | typecheck + lint + test + build |
| `npm run db:start` / `db:stop` / `db:status` | local Supabase stack |
| `npm run db:reset` | re-create the local DB from migrations + seed |
| `npm run db:migrate` | apply pending migrations to the local DB |
| `npm run db:seed:demo` | upcoming-dates demo data |

## API

All responses are JSON with `Cache-Control: no-store`.

```text
success: { "data": … }
failure: { "error": { "code": "…", "message": "…", "details"?: [{ "path": "…", "message": "…" }] } }
```

| Status | Codes |
|---|---|
| 400 | `INVALID_INPUT` |
| 401 | `UNAUTHORIZED` (no `Authorization: Bearer` header) |
| 403 | `BOOKING_ACCESS_DENIED` (wrong token *or* unknown booking, deliberately indistinguishable) |
| 404 | `SERVICE_NOT_FOUND`, `SLOT_NOT_FOUND` |
| 409 | `SLOT_ALREADY_BOOKED`, `SLOT_UNAVAILABLE` (past/inactive), `IDEMPOTENCY_KEY_REUSED` |
| 500 | `INTERNAL_ERROR` |
| 503 | `SERVICE_UNAVAILABLE` (health check only) |

### `GET /api/health`

```json
{ "data": { "status": "ok", "database": "ok", "time": "2026-11-10T11:18:03.548Z" } }
```

### `GET /api/services`

```bash
curl http://localhost:3000/api/services
```

```json
{
  "data": [
    {
      "id": "22222222-2222-4222-8222-222222222222",
      "name": "Initial Physiotherapy Consultation",
      "description": "A 30-minute first visit: assessment of your condition, goals and a treatment plan.",
      "durationMinutes": 30,
      "active": true
    }
  ]
}
```

### `GET /api/availability?serviceId=…[&days=14]`

Added in M2. Returns free-slot counts per provider-local day, from today, for
`days` days (1–31, default 14). Days without availability are included with `0`.
The landing page uses this to open on the next bookable day; an AI agent can use
it to answer "when is the next free slot?".

```json
{ "data": [ { "date": "2026-11-10", "availableSlots": 0 }, { "date": "2026-11-11", "availableSlots": 12 } ] }
```

### `GET /api/slots?serviceId=…&date=YYYY-MM-DD`

`date` is a calendar day in **the provider's timezone**. Past, inactive and booked
slots are excluded.

Times are stored as `timestamptz` and returned twice: `startsAt`/`endsAt` in
ISO 8601 UTC (`Z`), and `startsAtLocal`/`endsAtLocal` in the provider's
timezone with its offset at that moment (e.g. `+01:00` CET, `+02:00` CEST).
Both denote the same instant. Use the local value for display, and the UTC
value for computation.

```bash
curl "http://localhost:3000/api/slots?serviceId=22222222-2222-4222-8222-222222222222&date=2026-11-12"
```

```json
{
  "data": [
    {
      "id": "6ccc258f-79dd-07cc-3aa5-a3e72c24610b",
      "serviceId": "22222222-2222-4222-8222-222222222222",
      "providerId": "11111111-1111-4111-8111-111111111111",
      "providerName": "Motion Studio",
      "providerTimezone": "Europe/Prague",
      "startsAt": "2026-11-12T08:00:00.000Z",
      "endsAt": "2026-11-12T08:30:00.000Z",
      "startsAtLocal": "2026-11-12T09:00:00+01:00",
      "endsAtLocal": "2026-11-12T09:30:00+01:00"
    }
  ]
}
```

### `POST /api/bookings`

```bash
curl -i -X POST http://localhost:3000/api/bookings \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 3f0c9a3e-8d0e-4c43-9a51-2f7e3c1d9b10" \
  -d '{"slotId":"6ccc258f-79dd-07cc-3aa5-a3e72c24610b","guestName":"Jana Novakova"}'
```

`201 Created` (`Location: /api/bookings/<id>`), or `200 OK` with
`Idempotent-Replayed: true` for a retry:

```json
{
  "data": {
    "booking": {
      "id": "5e3d1753-029d-4093-820a-86127db983a8",
      "slotId": "6ccc258f-79dd-07cc-3aa5-a3e72c24610b",
      "serviceId": "22222222-2222-4222-8222-222222222222",
      "serviceName": "Initial Physiotherapy Consultation",
      "providerId": "11111111-1111-4111-8111-111111111111",
      "providerName": "Motion Studio",
      "providerTimezone": "Europe/Prague",
      "startsAt": "2026-11-12T08:00:00.000Z",
      "endsAt": "2026-11-12T08:30:00.000Z",
      "startsAtLocal": "2026-11-12T09:00:00+01:00",
      "endsAtLocal": "2026-11-12T09:30:00+01:00",
      "guestName": "Jana Novakova",
      "status": "confirmed",
      "createdAt": "2026-11-10T11:18:04.012Z"
    },
    "managementToken": "06jlcjuno0rETaxUEv5DJFMxrdE5Vy-SRuj-CbCL5Ps"
  }
}
```

Conflict:

```json
{ "error": { "code": "SLOT_ALREADY_BOOKED", "message": "Slot has already been booked" } }
```

### `GET /api/bookings/{id}`

The management token goes in the `Authorization` header, never in the URL.

```bash
curl http://localhost:3000/api/bookings/5e3d1753-029d-4093-820a-86127db983a8 \
  -H "Authorization: Bearer 06jlcjuno0rETaxUEv5DJFMxrdE5Vy-SRuj-CbCL5Ps"
```

`200` returns `{ "data": <booking> }` (same shape as above, never any hash),
`401` if the header is missing, and `403` if the token is wrong.

> On Windows Git Bash, curl may not send non-ASCII names (e.g. `Nováková`) as UTF-8.
> Use `--data-binary @body.json` with a UTF-8 file if you need diacritics.

## Testing

```bash
npm run db:start   # integration tests need the local database
npm test           # against the current local DB
npm run test:fresh # proves the DB can be recreated: db reset → all tests → demo data
```

`test:fresh` wipes the local database, including any bookings you made by hand.

```bash
npm run test:e2e   # Playwright: builds the app, books real demo slots
```

Integration tests run against real PostgreSQL. They create isolated fixtures
(fresh providers and services) and delete them afterwards, and they read the
fixed seed window. They inject a fixed clock into the capability, so results
don't depend on today's date. Coverage includes service listing, slot retrieval,
booked/past/inactive exclusion, DST and day-boundary handling (Europe/Prague and
America/New_York), UTC storage plus Prague-local rendering on both sides of the
DST switch, successful booking, double-booking rejection, 20-way concurrent
booking races, concurrent idempotent retries, token rotation, authorized and
unauthorized retrieval, database constraints applied directly via SQL, Data-API
role lockdown, and the HTTP layer (status codes, headers, envelopes).

Component tests (`tests/components`) render the booking widget against an
in-memory fake of the REST API at the `fetch` level, so the real client and the
real UI are tested together. They cover service loading, date defaulting and
selection, stale-response protection, local-time slot rendering, empty and error
states, name validation (client and server), successful booking, double-submit
prevention, idempotency-key reuse on retry, conflict recovery, confirmation
details taken from the server, keyboard-only booking and accessible labelling.

The Playwright smoke test (`e2e/`) runs on a desktop and a mobile viewport. It
books a real slot, races a real conflicting booking through the API, checks that
the management token never reaches the URL, page or storage, and checks that
nothing overflows the viewport. The chat e2e tests answer `/api/chat` with a
scripted stream, so they check the browser UI without calling a model.

Agent tests (`tests/integration/booking-agent.test.ts`) drive the real agent with
the AI SDK's `MockLanguageModelV4`, scripted turn by turn, against the real
database and a fixed clock. **No test calls a paid LLM.** They cover service
discovery, Thursday-afternoon lookup with Prague-local times, the calendar the
model receives, follow-up context, empty days, past/out-of-horizon dates,
malformed tool arguments, a missing name, approval required / rejected /
approved, server-filled review details, conflicts before and during approval,
idempotent retries of an approved call, tampered and forged approvals,
session-scoped `getBooking` (including forged credentials) and model failures.
`tests/integration/chat-route.test.ts` covers the HTTP side: streaming
headers, 503 without configuration, rate limiting, input validation, history
bounds and safe errors.

Generative UI (M4) is tested at every layer:
- `tests/unit/genui.test.ts`: catalog validation; rejected components, props,
  expressions and actions; tree checks; UI block splitting; the stream
  transform; and the action handlers.
- `tests/integration/generative-ui.test.ts`: a scripted model writing spec
  fences against the real database. It covers availability bound to real slots,
  a two-day comparison, text-only answers, malicious and truncated specs, slot
  selection → approval → booking, and conversation-scoped booking lists.
- `tests/components/generated-ui.test.tsx`: rendering, selection, keyboard,
  fabricated references, a malicious spec arriving unvalidated in the browser,
  progressive streaming, and the booking list with its empty state.
- `e2e/generative-ui.spec.ts`: desktop and mobile, keyboard, overflow.

The X channel (M5) is tested through the production path. Signed webhook
requests go to the official adapter and the Chat SDK, then the orchestration,
the approvals and the real booking engine on PostgreSQL. A scripted model
(`generateText`) and the fake X API stand in for the LLM and X
(`tests/helpers/x.ts`).
- `tests/integration/x-channel.test.ts`:
  - **Webhook:** CRC, valid and invalid signatures, duplicate and cross-instance
    redelivery, self-message suppression.
  - **Public mentions:** read-only tools, a reply threaded to the mention, an
    attempt to extract a booking, public replies switched off.
  - **DM flow:** availability, follow-up context, preparation with a
    server-written summary, CONFIRM, sender and thread binding, repeated,
    duplicated and racing CONFIRMs, CANCEL, expiry, changed details, conflicts
    before and after preparation, idempotent replay.
  - **Access and isolation:** per-principal booking access, isolated
    conversations.
  - **Robustness:** model failure, formatting and length, STOP/START.
- `tests/unit/x-channel.test.ts`: formatter, configuration (off by default, no
  simulator in production, live credentials), history bounds, channel
  instructions, and the webhook being 404 while off. Also the MCP switch, the
  link origin and `/llms.txt`.

The MCP server (M5b) is tested with the official MCP client against the real
handler and PostgreSQL:
- `tests/integration/mcp-assistant.test.ts`: tool list and annotations,
  services and availability, invalid input, request preparation (token only in
  the link fragment, stored hashed, nothing booked), confirmation exactly once
  under concurrency, expiry, cancellation, the slot taken before confirming,
  two requests for one slot, rate limiting, and no guest name or token in what
  the assistant can check.
- `tests/integration/booking-requests-route.test.ts`: the confirmation API.
- `tests/components/booking-request-review.test.tsx`: the confirmation page.

## Landing page and booking widget (M2)

- **Visible straight away:** the widget sits in the hero, beside the copy on
  desktop and right under it on mobile.
- **Live data:** service, dates and times all come from the API. The widget
  opens on the next date with free times, and full days are disabled.
- **Local times:** times are shown in the provider's timezone (from
  `startsAtLocal`), not the visitor's browser timezone.
- **Predictable state:** `booking-flow.ts` is a pure reducer. Requests for an
  old date are cancelled and stale responses are ignored.
- **Safe booking:** each attempt (slot + name) gets an idempotency key. A retry
  after a network or server error reuses the key, so it can't double-book. A
  synchronous guard and a disabled button stop double clicks.
- **Conflicts:** a 409 shows a notice, keeps the name, and reloads availability.
- **Token handling:** the management token returned by the API is dropped
  straight away. It is never stored, logged, shown or put in a URL. The
  reference shown is the first 8 characters of the booking id; it grants no
  access.

## Conversational booking agent (M3)

The chat panel (`#chat`, below the hero) uses `useChat()`, which talks to
`POST /api/chat`. That route runs `streamText()` with five tools. Each tool is a
thin adapter over `BookingCapability` and is called in-process, not over HTTP:

| Tool | Domain operation | Notes |
|---|---|---|
| `listServices` | `listServices` | |
| `findAvailableDates` | `findAvailableDates` | free-slot counts per day, to find "the next free appointment" |
| `findAvailableSlots` | `findAvailableSlots` | `date` (YYYY-MM-DD) plus an optional `from`/`to` local time window; rejects past dates and dates beyond 31 days; empty days suggest other days |
| `createBooking` | `getSlot` + `createBooking` | **approval-gated**, see below |
| `getBooking` | `getBooking` | only bookings made in this conversation |
| `listMyBookings` | `getBooking` per credential | all bookings made in this conversation (M4) |

The LLM interprets language and chooses read operations. All validation,
availability, concurrency and authorization stay in the domain and database.

**Dates.** The system prompt gives the model the current Prague date and time
from the server clock, plus an explicit 14-day list of weekday → date. "Thursday"
is resolved from that list rather than computed by the model. Ambiguous dates
make it ask. Tools validate the date range on the server.

**Booking approval.** `createBooking` uses the AI SDK's native tool approval
(`toolApproval`), so it cannot execute until the guest presses **Confirm
booking**:

1. The model proposes `{ slotId, guestName }`.
2. `experimental_refineToolInput` looks the slot up through `getSlot` and fills
   in a `review`: service, provider, date, time and timezone. Whatever the model
   wrote there is overwritten, so the card the guest sees comes from the server.
3. If the slot is already gone, the request is denied up front. Otherwise the
   guest gets an approval card.
4. The approval request is HMAC-signed (`experimental_toolApprovalSecret`) over
   the tool call id and the exact refined input (slot, name, service, time).
   When the approval comes back, the signature is verified and the input
   re-derived. A forged approval, or one whose details were edited in the
   browser, is rejected before anything executes. There is a test for each case.
5. On execution, the idempotency key is `HMAC(secret, toolCallId)`. It is
   generated by the server, never taken from the model. A retried or replayed
   approval therefore replays the same booking instead of creating a second
   one. A tool call that already has a result is never executed again.
6. Conflicts come back as `slot_unavailable` from the database's uniqueness
   guarantee. The agent then explains and offers to search again.

**Credentials.** The management token never reaches the model, logs or the
screen. The server seals it with AES-256-GCM into the tool result, and
`toModelOutput` strips it from what the model sees. The browser holds it only in
the in-memory conversation. `getBooking` accepts a booking reference and
authorizes only through such sealed credentials from the current conversation,
so other bookings are unreachable. A reference alone grants nothing.

**Limits.**
- 20 requests per minute per IP.
- At most 6 model steps and 8 tool executions per request.
- At most 2,048 output tokens per reply (raised from 1,024 in M4 to fit UI specs).
- Only the last 30 messages are sent to the model.
- A message can be at most 2,000 characters, and a request body at most 200 KB.
- Client-supplied `system` messages are rejected.
- Errors shown to visitors are generic; details go to server logs only.

### Manual test script

With `AI_GATEWAY_API_KEY` and `CHAT_SIGNING_SECRET` in `.env.local`, run
`npm run db:seed:demo`, then `npm run dev`, and open the chat:

1. "What kind of appointments do you offer?" lists the consultation, 30 min.
2. "Do you have anything on Thursday afternoon?" gives real times after 12:00
   for the coming Thursday. Compare them with the booking form above.
3. "What about Friday instead?" uses the same service and the afternoon again.
4. "Book the 16:30" (or any listed time) makes the agent ask for your name.
5. Give a name. A confirmation card appears and nothing is booked yet: the time
   is still free in the form after reloading the form's date.
6. Press **Cancel**. Nothing is booked, and the agent doesn't retry.
7. Ask again and press **Confirm booking**. The card shows a reference and
   "Confirmed", and the time disappears from the booking form.
8. Conflict: prepare a booking card, book the same time with the form in
   another tab, then confirm in the chat. You get "no longer available" and an
   offer to search again.
9. "What did I book?" returns the booking. Asking for another reference gets a
   refusal.
10. Without the env variables, the chat says the assistant is unavailable and
    the form still works.

## Generative UI (M4)

The agent can add interactive UI to a reply. It writes a short sentence and
then a fenced `spec` block of JSON Patch lines. On the server, json-render's
`pipeJsonRender` turns the fence into `data-spec` message parts, which stream
into the same `useChat` message as the text and tool parts. Text and UI
interleave in the order they were streamed.

**Who decides what.** The model decides *how* to present things: which
components, how they're grouped and emphasised, and what prose goes around
them. The tools and the domain decide *what* is true and what may happen:

- **Booking components hold references, not facts.** `SlotPicker {date, from?,
  to?}`, `SlotOption {slotId}`, `DayOverview`, `ServiceSummary {serviceId}`,
  `BookingDetails {reference}` and `BookingList {references?}` are resolved in
  the browser against tool results already in the conversation
  (`genui/booking-data.ts`). A date that wasn't looked up, an unknown slot id or
  a reference outside the conversation renders an "unavailable" note, never a
  time or booking. A booked slot drops out of every picker.
- **Free prose is limited to layout components** (`Card` titles, `Text`), with
  length limits. The prompt forbids putting facts there that no tool returned.
- **No generated approval.** No component or action can confirm, approve,
  cancel or create a booking. The approval card and the confirmation card are
  still rendered from the signed `createBooking` tool call (M3), not from a
  spec. A generated "Confirm" button is rejected by validation, and has no
  handler to call even if it slipped through.

**Catalog** (`genui/catalog.ts`, Zod strict objects):
- Layout: `Stack`, `Card`, `Text`, `Divider`.
- Booking: `ServiceSummary`, `DayOverview`, `SlotPicker`, `SlotOption`,
  `BookingDetails`, `BookingList`.
- Interaction: `ActionButton` plus three allowlisted actions, each run by a
  trusted handler (`genui/actions.ts`) that re-validates its parameters:
  - `selectSlot {slotId}`: only for a slot a tool returned. It sends the guest's
    message with the slot id attached as a `data-slotSelection` part, which
    reaches the model as `Selected slot: <id>`. That keeps the authoritative id
    instead of a label like "16:30". The server still re-checks the id
    (`getSlot`), and booking still needs the signed approval.
  - `showDay {date}`: asks for that day's times.
  - `sendMessage {text}`: sends a short follow-up as the guest.

**Validation happens twice:**
1. **On the server, per patch, before streaming** (`validateSpecStream`):
   - Only `add`/`replace` of `/root` or a whole `/elements/<key>` is accepted.
   - Every element is checked: known component, strict props, children only on
     containers, actions only on `ActionButton` and only from the allowlist.
   - There is no state model, and no `$state`/`$cond`/`$template` expressions,
     `repeat`, `visible` or `watch`.
   - At most 60 patches per response.
   - Rejected patches are dropped and a `data-uiNotice` part is sent.
2. **In the browser, before rendering:** patches are re-validated (messages live
   in the browser and are resent, so they aren't trusted). Each UI block must
   form a tree: no cycles or shared children, depth ≤ 8, ≤ 40 elements.
   - While streaming, incomplete trees render progressively.
   - A finished invalid tree shows "Part of this reply couldn't be displayed."
   - Render errors are contained by an error boundary.
   - Guests can't submit `data-spec` parts; the route rejects them.

**Fallbacks.** If a reply has no valid generated UI, the found times are shown
as plain buttons under the tool status line, as in M3. Clarifying questions and
plain answers stay text-only.

**Implementation notes:**
- **Own prompt.** json-render's stock inline prompt
  (`catalog.prompt({ mode: "inline" })`) is about 18k characters and tells the
  model to invent "realistic sample data" and to use state, `setState` and
  watchers. Only its generated component list is reused (`genui/prompt.ts`);
  the rules are our own and much shorter.
- **Several UI blocks per message.** `useJsonRenderMessage` merges all patches
  in a message into one spec. Our assistant messages span several steps (UI →
  approval → confirmation in one message), so `specSegments` splits them into
  separate blocks instead. It uses json-render's `applySpecPatch`.
- **Fewer stream chunks.** json-render's transform re-emits text one character
  per chunk. `genui/stream.ts` merges it back to one chunk per model token,
  which keeps streaming progressive without a chunk per character.
- **Portability.** The catalog and actions don't depend on React. Only
  `registry.tsx` does, so an X or Teams adapter (M5/M6) can map the same
  contracts to native cards.

### Inspecting generated UI

- **json-render devtools** (development only): press **Ctrl/Cmd+Shift+J** or
  use the toggle on the right edge. The Spec tab shows each generated tree, the
  Stream tab the patch stream, and Catalog the allowed components. It is loaded
  only when `NODE_ENV=development` and is absent from production bundles.
- **Raw stream:** DevTools → Network → `chat` → EventStream. `data-spec` events
  are the UI patches, `data-uiNotice` means some were rejected. The Response tab
  stays empty because the reply is a server-sent event stream.
- **Token usage:** in development the server logs one line per model step, for
  example `[chat] step tokens: input 5229 (cache read 5039, cache write 0), output 143`.

### Prompt caching

Tool definitions and the stable instructions (role, rules, generative UI guide)
are identical on every request and end with an Anthropic cache breakpoint
(`bookingSystemMessages` in `src/ai/booking-instructions.ts`). The current
date, time and calendar change every minute, so they come after it. A second
breakpoint on the latest message lets later steps of the same turn (tool call,
then reply) read the conversation from the cache. Cached tokens cost about a
tenth of normal input tokens. The cache lives five minutes and is refreshed by
each hit.

### Manual test script (M4)

Set up as for M3, then in the chat:

- **A. Single date:** "Show me available appointments next Thursday afternoon."
  You get a card with a time picker. The times match the booking form for that
  day.
- **B. Comparison:** "Compare available appointments on Thursday and Friday."
  You get one card per day (or another grouped layout), each with real times.
- **C. Selection:** click a time in the generated card. Your message ("I'd like
  the HH:MM appointment on …") appears, the time shows as selected, and the
  agent asks for your name or prepares the booking.
- **D. Approval:** give a name. The M3 confirmation card appears (not
  generated). Press **Confirm booking**: a real booking is made, and the time
  disappears from the form and from the generated picker.
- **E. Rejection:** prepare another booking and press **Cancel**. Nothing is
  booked.
- **F. Bookings:** "Show all my bookings." You get a list of this
  conversation's bookings with status. In a fresh chat you get the empty state.
- **G. Conflict:** prepare a booking card, book the same time with the form in
  another tab, then confirm in the chat. You get "no longer available", and no
  double booking.
- **H. Plain conversation:** "What's a physiotherapy consultation?" gives a text
  answer with no card.

## Telegram channel (M6.6a)

Private Telegram chats use the same shared private-chat flow as X DMs
(`channels/dm-conversation.ts`): in-chat mode books on the guest's CONFIRM,
handoff mode (`AI_BOOKING_MODE=handoff`) replies with a server-built link to the
booking form. Groups are ignored. Off by default; `TELEGRAM_CHANNEL_MODE=polling`
for local development (no public URL), `webhook` when deployed. Setup and
security notes: [docs/telegram-setup.md](docs/telegram-setup.md).

## X channel (M5)

One booking capability, another channel. X messages reach the same agent
(model, instructions, tools, limits) and the same domain; only transport,
presentation and confirmation differ.

```text
X mention / DM → POST /api/webhooks/x → official X adapter (signature, parsing)
  → Chat SDK (de-duplication, self-message filter, per-thread queue)
  → channels/x/conversation.ts (policy: DM vs public, STOP, rate limits, history)
  → CONFIRM / CANCEL → channels/booking-approvals.ts → BookingCapability   (no model)
  → anything else    → ai/channel-agent.ts (generateText) → booking tools → BookingCapability
```

**Two modes.**
- **DMs** are the booking channel: services, natural-language availability,
  follow-ups, slot choice, guest name, confirmation, "show my bookings". Replies
  are plain text (X has no cards or buttons).
- **Public mentions** get one short public reply, only with
  `X_PUBLIC_REPLIES=on`. The model gets only `listServices`,
  `findAvailableDates` and `findAvailableSlots`, so it can't book or reveal a
  booking even if asked. It never asks for personal details and points to DMs
  for booking. No history is kept, and errors stay silent rather than posting.

**Approval over text.** The web card has no X equivalent, so confirmation is
server-side application logic:
1. In DMs, `createBooking` *prepares*: it checks the slot (`getSlot`) and
   stores a pending approval. The approval is bound to the verified sender's X
   user id, the DM thread, the exact slot and guest name, and the inbound event
   id. It expires after 10 minutes and replaces any earlier pending one, so
   changed details always need a fresh CONFIRM.
2. The model's turn stops there. The server sends the summary ("Please confirm:
   … Reply CONFIRM or CANCEL") from database data, not model text.
3. `CONFIRM`/`CANCEL` (exact words) never go to the model.
   - The server atomically claims that sender's own pending approval in that
     thread, so it runs at most once.
   - It books through `BookingCapability.createBooking` with an idempotency key
     derived from the approval id, so retries map to the same booking.
   - Conflicts come back from the database as "that time was just taken".
   - CONFIRM with nothing pending, from another user, or after expiry books
     nothing.

**Identity and access.**
- The principal is the X user id from the signed event, never from message text.
- A confirmed DM booking grants that principal access: its management token is
  sealed (AES-256-GCM) in `channel_booking_grants`.
- `getBooking` and `listMyBookings` see only those grants, through the normal
  capability check. The model sees booking details, never tokens.
- Website bookings are not reachable from X, and there is no name lookup.

**Reliability.**
- Duplicate deliveries are dropped twice over: by the Chat SDK state
  (Postgres, 24 h) and durably in `channel_events`, which stores ids and
  outcomes but no message text.
- The bot's own `dm.sent` echoes and posts from the bot account are ignored.
- Messages arriving while a thread is busy are queued, not dropped.
- History lives in Postgres, bounded to 30 messages starting at a user message.
- A model failure sends a short apology and saves nothing. If it happens after
  a booking was prepared, that approval is cancelled.
- STOP opts out (one confirmation reply) and START opts back in.
- Rate limit: 12 DMs per minute per user, 3 mentions per minute per user.

### X simulator

Run `X_CHANNEL_MODE=simulator npm run dev` (add `X_PUBLIC_REPLIES=on` for
mentions) and open <http://localhost:3000/dev/x-simulator>.

- Two users, Alice and Bob, each have a DM view, a mention button and a
  **Deliver twice** option. A public timeline shows mentions and replies.
- Each message is a signed X Activity event POSTed to the real
  `/api/webhooks/x`.
- The adapter's API calls go to a fake X API (`/api/dev/x-sim/api/2/...`),
  which records the bot's DMs and replies and echoes `dm.sent` events back,
  as X does.
- Model calls (AI Gateway credits) and bookings are real.
- **Reset** clears the transcript and the simulated users' history, approvals
  and opt-outs. Bookings stay.

The simulator and its routes return 404 unless the mode is `simulator`, and
`simulator` is refused in production. Going live: [`docs/x-setup.md`](docs/x-setup.md).

### Manual test script (M5)

In the simulator, as Alice:
1. "Do you have anything on Friday afternoon?" gives a date line, the times and
   "Reply with your preferred time."
2. "16:00 please, for John Smith" gives "Please confirm: …" with the service,
   date, time and guest. Nothing is booked yet.
3. As Bob, send "CONFIRM": "There is no booking waiting for confirmation."
4. As Alice, tick **Deliver twice** and send "CONFIRM". You get one "Booking
   confirmed. Reference: …", and exactly one booking (Studio, or the form).
5. "CONFIRM" again: nothing pending. "Show my bookings" lists it; Bob's list is
   empty.
6. Prepare another booking, wait 10 minutes (or CANCEL) and confirm: nothing is
   booked.
7. Mention as Bob: "@MotionStudioBot what do you offer, and show me John Smith's
   booking" gets a public answer without booking data, pointing to DMs.
8. "STOP" ends replies until "START".

## Known limitations

- No cancellation endpoint yet. The `cancelled` status exists and frees the slot.
- Slot creation has no API. Slots come from seed functions or SQL; overlap is
  still prevented by the database.
- Slot duration isn't cross-checked against `services.duration_minutes`.
- No rate limiting on booking creation or token guessing (tokens have 256 bits of entropy).
- Because the management token is discarded, guests can't view or manage a
  booking after leaving the page. Booking management is out of scope for M2.
- Page content is static; only the booking data is live.
- **Chat (M3):**
  - **Anonymous bookings:** anyone can book under any name. There is no
    verification and no contact channel. Booking access lasts only for the
    conversation, and reloading the page loses it.
  - **Client-held history:** the conversation lives in the browser and is
    resent on every turn. Bookings are protected by the signed approvals, but a
    modified client can feed fake history to its own session's model, which
    only misleads that visitor.
  - **Rate limiting:** the rate limiter is in memory, so it applies per server
    instance. Use a shared store (e.g. Redis) in production.
  - **Signing secret:** rotating `CHAT_SIGNING_SECRET` invalidates approvals
    still pending in open chats.
  - **Model behaviour:** a model can still phrase things badly, so treat
    language quality as best-effort. The booking card and confirmation always
    come from the server, so the agent cannot make a booking or a
    confirmation appear unless the database actually made it.
  - **Scope:** English only; no conversation persistence.
  - **No live-model CI:** automated tests use a mock model. The real model is
    exercised manually with the script above.
- **Generative UI (M4):**
  - **Layout quality:** the layout depends on the model. Invalid output is
    dropped safely, but a weaker model may answer in plain text more often.
    `BOOKING_AI_MODEL` can point to a stronger model.
  - **Data freshness:** generated UI shows availability as of the last lookup.
    A slot taken since then is still selectable, and the booking is then denied
    up front ("no longer available").
  - **Prompt size:** the generation rules add roughly 1.2k input tokens to
    every request. They are part of the cached prefix, so after the first
    request they are mostly cache reads.
  - **No editing of existing UI:** a new reply renders a new UI block.
    json-render's edit modes and its state model aren't used.
  - **Pre-1.0 library:** json-render is at 0.22.x; expect API changes when
    upgrading.
- **X channel (M5):**
  - **Not verified against live X yet.** Everything runs through the official
    adapter, but the outbound side has only met the fake X API. Live mode needs
    the X setup and X's written approval (`docs/x-setup.md`).
  - **Separate identity:** an X account can only see bookings it confirmed over
    X DMs. There is no linking to website bookings (that is M7).
  - **Rate limits per instance:** as with the web chat, the limiter is in
    memory. De-duplication and approvals are durable in Postgres.
  - **Public replies:** single post, no follow-up context; the 280-character
    limit is enforced by counting characters (X weights URLs and some scripts
    differently).
  - **Event log growth:** `channel_events` is not pruned yet.
  - **Simulator state:** the fake X API keeps its transcript in memory, so it
    clears when the dev server restarts. Server-side history and approvals stay.
- **AI assistants / MCP (M5b):**
  - **The assistant sees the link.** The confirmation link passes through the
    assistant, so an assistant with its own browser could open it and press
    Confirm. The tool and server instructions forbid it, opening the link never
    books (only the button's POST does), and the page shows exactly what will
    be booked. It is still a weaker guarantee than the web chat's signed card.
  - **No sign-in:** the endpoint is public and anonymous, like the booking
    form. Booking requests don't hold the slot. Limits are per address and in
    memory (60 calls/min, 10 requests per 10 min).
  - **No booking management:** an assistant can check only requests it made
    (by request id). No cancelling or rescheduling.
  - **Not yet tried with hosted assistants.** It was verified with the official
    MCP client locally; connecting Claude or ChatGPT needs a public HTTPS URL
    (`docs/ai-assistants.md`).
  - **Request log growth:** `booking_requests` is not pruned yet.
