# X channel: setup and going live (M5)

The X channel works without any X account: `X_CHANNEL_MODE=simulator` runs the
full stack (signed webhooks → official adapter → agent → approvals → database)
against a local fake X API. This guide covers the real X side.

> **Approval first.** X's Automation Rules (updated April 2026) and the
> Developer Agreement require **X's prior written approval** before an app
> posts AI-generated replies. Request it through X's Policy Support form and
> keep `X_CHANNEL_MODE=off` (or `simulator`) until you have it. The bot replies
> only to people who wrote to it first (a DM or a mention), sends one reply per
> message, honours STOP, and never sends unsolicited or bulk messages.

## 1. Accounts

1. **Your developer account.** Sign in at <https://console.x.com> with your own
   X account and accept the developer terms.
2. **A dedicated bot account**, separate from your personal one, for example
   `@MotionStudioBot` (handles are at most 15 characters). In the bot account:
   Settings → Your account → Account information → **Automation** → set your
   personal account as the managing account. X then shows the "Automated"
   label on the profile. Say in the bio that it is an automated booking
   assistant.
3. **Credits.** X API access is pay-per-use: buy credits in the console (no
   subscription, no free tier). Prices at the time of writing (check the
   console, they change): DM received $0.010, DM sent $0.015, reply post
   $0.010–0.015, `GET /2/users/me` $0.010. Set a spending limit. A demo
   conversation of ten messages costs roughly $0.25. If requests fail with
   `client-not-enrolled`, move the app to the Pay-per-use package and the
   Production environment.

## 2. The X app

In the console: create a Project and an App, then:

1. **Keys and tokens:** copy the **API Key Secret** (consumer secret) to
   `X_CONSUMER_SECRET`. It verifies webhook signatures and answers X's CRC
   checks.
2. **User authentication settings → Set up:** OAuth 2.0, app type *Web App,
   Automated App or Bot* (confidential client), permissions **Read and write
   and Direct message**. Callback URI: `http://127.0.0.1:8080/callback`.
   Website: your deployment URL.
3. Copy the **OAuth 2.0 Client ID** and **Client Secret**.

## 3. Bot tokens (OAuth 2.0, PKCE)

Log in to x.com **as the bot account** in your browser, then in your own
terminal (the output contains secrets):

```bash
X_CLIENT_ID=... X_CLIENT_SECRET=... node scripts/x-oauth.mts
```

Open the printed URL, approve, and copy the printed lines into `.env.local`:
`X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_REFRESH_TOKEN`, `X_USER_ID`, `X_USERNAME`.
Scopes requested: `tweet.read tweet.write users.read dm.read dm.write
offline.access`.

User access tokens expire after about two hours. With `X_CLIENT_ID` +
`X_REFRESH_TOKEN` the adapter refreshes them itself and stores the **rotated**
refresh token in the `chat_state_cache` table (set `X_ENCRYPTION_KEY`, a base64
32-byte key from `openssl rand -base64 32`, to encrypt it). X rotates refresh
tokens, so after the first refresh the value in `.env.local` is spent; if that
table is wiped, run the script again.

[xurl](https://github.com/xdevplatform/xurl), X's official CLI
(`npm install -g @xdevplatform/xurl`), is handy for checks:
`xurl auth apps add bot --client-id … --client-secret …`, `xurl auth oauth2 --app bot`,
`xurl /2/users/me`. Its stored tokens live in `~/.xurl/auth.yml`.

## 4. Webhook and subscriptions

The endpoint is `https://<your-domain>/api/webhooks/x` (public HTTPS, no port).

- `GET` answers X's CRC challenge (HMAC-SHA256 of `crc_token` with the
  consumer secret). X sends it on registration and then hourly.
- `POST` receives events. Each one is checked against the
  `x-twitter-webhooks-signature` header before it is parsed; invalid requests
  get `401`. Valid ones get `200` at once and are handled after the response
  (Next.js `after()`), so slow model turns don't cause X retries.

Steps:

1. Deploy with `X_CHANNEL_MODE=live` (see below) so the endpoint answers CRC.
2. Console → your app → **Webhooks**: add the URL. X validates it immediately.
3. Console → **Activity / subscriptions** (one time) for the bot user:
   `dm.received`, `dm.sent` and, if public replies are wanted,
   `post.mention.create`. These are private events, so the bot account must
   have authorized the app (step 3). The Chat SDK docs recommend the console
   over scripting these subscriptions.

**Local testing against real X (optional):** `xurl webhook start` opens an
ngrok tunnel (needs `NGROK_AUTHTOKEN`) and logs raw events, which is useful to
see real payloads. To reach the app itself, tunnel to `npm run dev` (for
example `ngrok http 3000`) and register `https://<id>.ngrok-free.app/api/webhooks/x`.

## 5. Configuration

| Variable | Needed for | Notes |
|---|---|---|
| `X_CHANNEL_MODE` | always | `off` (default, webhook 404), `simulator` (dev only), `live` |
| `X_PUBLIC_REPLIES` | mentions | `on` to answer public mentions. Off by default: DMs only. |
| `X_CONSUMER_SECRET` | live | API Key Secret |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_REFRESH_TOKEN` | live | managed token refresh (recommended) |
| `X_USER_ACCESS_TOKEN` | live, alternative | static token; stops working after ~2 hours |
| `X_USER_ID`, `X_USERNAME` | live | bot identity, from the script; required |
| `X_ENCRYPTION_KEY` | recommended | encrypts the stored refresh token |
| `ANTHROPIC_API_KEY` or `AI_GATEWAY_API_KEY`, `CHAT_SIGNING_SECRET` | always | same as the web chat (M3) |

`live` refuses to start without the credentials; `simulator` refuses to run
when `NODE_ENV` or `VERCEL_ENV` is `production`. Use the same
`CHAT_SIGNING_SECRET` on every instance: it derives the booking idempotency
keys and seals the stored booking credentials.

**Database:** the X tables come from
`supabase/migrations/20261112120000_channel_x.sql` (`npx supabase db push` for
hosted Supabase). The Chat SDK Postgres state uses the same `DATABASE_URL`
with `autoCreateSchema: false`.

## 6. Development → live checklist

1. `X_CHANNEL_MODE=simulator`, run through the manual script in the README.
2. Accounts, app, tokens and credits set up (sections 1–3).
3. **X's written approval for AI replies received.**
4. Deploy with `X_CHANNEL_MODE=live`, `X_PUBLIC_REPLIES` unset (DMs only).
5. Register the webhook and subscriptions (section 4).
6. From a second personal account, DM the bot: ask, pick a time, CONFIRM.
   Check the booking in Studio (`docs/admin-queries.sql`).
7. Only then consider `X_PUBLIC_REPLIES=on`.

Until steps 2–6 are done, the X integration is **implemented and tested
against the simulator**, but not verified live.
