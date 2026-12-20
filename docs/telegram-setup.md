# Telegram channel: setup (M6.6a)

The booking assistant answers in **private Telegram chats** with the same agent, rules and
booking flow as the X direct messages:

- **In-chat mode** (this repo's default): the assistant prepares a booking, and the guest's own
  `CONFIRM` reply, checked by the server, books it.
- **Handoff mode** (`AI_BOOKING_MODE=handoff`, Redpoint): the assistant finds a slot and the
  server sends a link to the site's booking form with that slot filled in. Nothing is booked in
  the chat and no personal data is asked for.

Groups and channels are ignored, even if someone adds the bot to them. `/start` welcomes,
`/stop` (or `STOP`) opts out, and `/start` again opts back in.

Telegram needs no approval and costs nothing. A bot takes a few minutes to create.

## 1. Create the bot

1. In Telegram, open **@BotFather** and send `/newbot`. Choose a display name (for example
   "Motion Studio booking") and a username ending in `bot`.
2. BotFather replies with the **bot token**. Treat it like a password.
3. Recommended, also in BotFather:
   - `/setdescription` and `/setabouttext`: say it is an automated booking assistant;
   - `/setjoingroups` → **Disable**, so nobody can add the bot to groups;
   - `/setcommands`: `start - Start`, `stop - Stop messages`.

Use **two bots**: one for local development (polling) and one for the deployed site
(webhook). Polling deletes a bot's webhook, so the two modes can't share a bot.

## 2. Local development (polling, no public URL)

In `.env.local`:

```bash
TELEGRAM_CHANNEL_MODE=polling
TELEGRAM_BOT_TOKEN=<dev bot token>
TELEGRAM_BOT_USERNAME=<dev bot username, without @>
```

Run `npm run dev`. The log shows `[telegram] polling as @…`. Message the bot in Telegram.
The model key (`AI_GATEWAY_API_KEY` or `ANTHROPIC_API_KEY`) and the database must be set up as
for the web chat.

## 3. Deployed (webhook)

1. Set these environment variables (for example on Vercel), then redeploy:

   | Variable | Value |
   |---|---|
   | `TELEGRAM_CHANNEL_MODE` | `webhook` |
   | `TELEGRAM_BOT_TOKEN` | the production bot's token |
   | `TELEGRAM_BOT_USERNAME` | its username, without `@` |
   | `TELEGRAM_WEBHOOK_SECRET_TOKEN` | 32–256 random characters, e.g. `openssl rand -hex 32` |
   | `TELEGRAM_ALLOWED_USER_IDS` | optional: comma-separated user ids of testers (staging) |
   | `PUBLIC_SITE_URL` | handoff mode: the site origin used in booking-form links |

2. Put the same token and secret in your local `.env.local` and register the webhook. The script
   never prints them:

   ```bash
   npm run telegram:webhook -- set https://your-site.example
   npm run telegram:webhook -- info
   ```

3. Message the bot. `info` shows the last delivery error, if any.

To find a tester's user id, ask them to message **@userinfobot**.

## How it is protected

- Every webhook request must carry the secret token (`x-telegram-bot-api-secret-token`).
  The adapter compares it in constant time before parsing anything; unverified webhooks are
  never accepted, whatever the environment says.
- The sender comes from the verified update, never from message text. Only the user's own
  private chat is answered: the thread id must equal `telegram:<their user id>`.
- Updates are de-duplicated twice: in the Chat SDK state for 24 hours, and durably in
  `channel_events`. An edited message keeps its id, so it is not answered twice.
- Replies are sent as plain text (no Markdown parsing). Booking summaries, confirmations and
  booking-form links are written by the server, never by the model.
- No message text is stored outside the bounded conversation history
  (`channel_conversations`, last 30 messages). The Chat SDK's own message history is off.
- Per-user rate limit (12 messages a minute) and opt-out, as on X.

## Data and privacy

Messages pass through Telegram's servers. Chats with bots are not end-to-end encrypted. Say so
in the privacy notice. The assistant must not ask about symptoms or health details.
