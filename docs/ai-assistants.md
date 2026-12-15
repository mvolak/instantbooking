# AI assistants: booking over MCP (M5b)

The studio is an [MCP](https://modelcontextprotocol.io) server. A guest adds it
to their own AI assistant and books by talking to it. The assistant brings the
model, so nothing here calls an LLM, and the X channel isn't needed.

```
Guest ⇄ their assistant (Claude, ChatGPT, Cursor, …)
            │  MCP, Streamable HTTP: /api/mcp
            ▼
   list_services · find_available_dates · find_available_slots   (read-only)
   request_booking ──► one-time link ──► guest opens /booking-request, presses Confirm
   check_booking_request ◄── confirmed + reference
```

## How a booking works

1. The assistant calls `request_booking` with a slot and the guest's name. The
   server checks both against the database and stores a pending request. It
   does **not** book and does not hold the slot.
2. The tool returns `confirmationUrl` (`/booking-request#<one-time token>`) and a
   `requestId`. The token is in the URL fragment, so browsers never send it to
   the server with the page request. It is stored only as a SHA-256 hash.
3. The guest opens the link and sees the details from the database, not from
   the assistant. Only pressing **Confirm** books. That runs at most once, with
   a per-request idempotency key, so double clicks, reloads and races can't
   create a second booking. The link expires after 15 minutes.
4. The assistant calls `check_booking_request` and gets `confirmed` plus the
   booking reference. It never sees a management token.

## Try it locally

```bash
npm run dev
node scripts/mcp-smoke.mts http://localhost:3000   # prints a confirmationUrl
```

Open the printed link to confirm or cancel. For an interactive tool explorer,
run `npx @modelcontextprotocol/inspector` and connect to
`http://localhost:3000/api/mcp` (Streamable HTTP).

If `npm run dev` keeps reloading the page after dependencies change, stop it,
delete `.next/dev` and start it again.

## Connect a real assistant

Hosted assistants need a public HTTPS URL. Deploy the app, or tunnel the dev
server (for example `ngrok http 3000`), and set `PUBLIC_SITE_URL` to that
origin so the links point there.

- **Claude** (claude.ai or desktop): Settings → Connectors → Add custom
  connector → `https://<your-domain>/api/mcp`.
- **ChatGPT:** add the URL as an MCP connector or app (developer mode).
- **Claude Code:** `claude mcp add --transport http motion-studio https://<your-domain>/api/mcp`.
- **Cursor and other MCP clients:** add an HTTP server with that URL.

Menus and names change between versions; look for "custom connector" or "MCP
server". No sign-in is needed: the endpoint is public, like the booking form.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `MCP_SERVER` | on | `off` makes `/api/mcp` answer 404 (`/llms.txt` then omits it) |
| `PUBLIC_SITE_URL` | request origin | Origin used in confirmation links. Set it in production. |

Database: `supabase/migrations/20261214120000_booking_requests.sql`
(`npx supabase db push` for hosted Supabase).

## Limits

- 60 MCP requests per minute and 10 booking requests per 10 minutes per client
  address, plus 30 confirmation-page calls per minute. The counters are in
  memory, per instance.
- The assistant sees the link. An assistant with its own browser could press
  Confirm itself. The instructions forbid it, but only the guest can tell. See
  the README's known limitations.
