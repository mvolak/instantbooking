import { describe, expect, it } from "vitest";
import { bookingInstructions } from "@/ai/booking-instructions";
import { readTelegramChannelConfig } from "@/channels/telegram/config";

const TOKEN = "123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOppQQ";
const SECRET = "s".repeat(40);

describe("readTelegramChannelConfig", () => {
  it("is off unless switched on", () => {
    expect(readTelegramChannelConfig({})).toMatchObject({ ok: false, mode: "off" });
    expect(readTelegramChannelConfig({ TELEGRAM_CHANNEL_MODE: "yes" })).toMatchObject({ ok: false, mode: "off" });
  });

  it("requires a secret token in webhook mode", () => {
    const env = { TELEGRAM_CHANNEL_MODE: "webhook", TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_BOT_USERNAME: "@StudioBot" };
    expect(readTelegramChannelConfig(env)).toMatchObject({ ok: false, mode: "webhook" });
    expect(readTelegramChannelConfig({ ...env, TELEGRAM_WEBHOOK_SECRET_TOKEN: "short" })).toMatchObject({ ok: false });
    expect(readTelegramChannelConfig({ ...env, TELEGRAM_WEBHOOK_SECRET_TOKEN: SECRET })).toEqual({
      ok: true,
      config: { mode: "webhook", botToken: TOKEN, secretToken: SECRET, botUserName: "StudioBot", allowedUserIds: [], apiBaseUrl: undefined },
    });
  });

  it("rejects malformed tokens and allowlists", () => {
    const env = { TELEGRAM_CHANNEL_MODE: "polling", TELEGRAM_BOT_USERNAME: "StudioBot" };
    expect(readTelegramChannelConfig({ ...env, TELEGRAM_BOT_TOKEN: "nope" })).toMatchObject({ ok: false });
    expect(
      readTelegramChannelConfig({ ...env, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ALLOWED_USER_IDS: "12, abc" }),
    ).toMatchObject({ ok: false });
    expect(readTelegramChannelConfig({ ...env, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ALLOWED_USER_IDS: " 12 , 34 " })).toMatchObject({
      ok: true,
      config: { mode: "polling", allowedUserIds: ["12", "34"] },
    });
  });

  it("never polls in production or on Vercel", () => {
    const env = { TELEGRAM_CHANNEL_MODE: "polling", TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_BOT_USERNAME: "StudioBot" };
    expect(readTelegramChannelConfig({ ...env, NODE_ENV: "production" })).toMatchObject({ ok: false });
    expect(readTelegramChannelConfig({ ...env, VERCEL: "1" })).toMatchObject({ ok: false });
  });
});

describe("private-chat instructions", () => {
  const base = { now: new Date("2030-01-08T09:00:00Z"), timeZone: "Europe/Prague" };

  it("names the platform and keeps text confirmation in in-chat mode", () => {
    const telegram = bookingInstructions({ ...base, channel: "dm", platform: "telegram" });
    expect(telegram).toContain("a private Telegram chat");
    expect(telegram).toContain("confirmed in this Telegram conversation");
    expect(telegram).toContain("reply CONFIRM or CANCEL");
  });

  it("hands off to the booking form and never collects personal data in handoff mode", () => {
    const handoff = bookingInstructions({ ...base, channel: "dm", platform: "telegram", bookingMode: "handoff" });
    expect(handoff).toContain("call openBookingForm");
    expect(handoff).toContain("Never ask for or accept names");
    expect(handoff).not.toContain("createBooking");
    expect(handoff).not.toContain("CONFIRM");
  });
});
