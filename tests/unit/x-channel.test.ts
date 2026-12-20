import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it } from "vitest";
import { bookingInstructions } from "@/ai/booking-instructions";
import { readXChannelConfig, X_SIMULATOR } from "@/channels/x/config";
import { boundXHistory, MAX_X_HISTORY_MESSAGES, stripLeadingHandles } from "@/channels/x/conversation";
import {
  clampText,
  formatApprovalRequest,
  formatAvailability,
  formatConfirmation,
  formatPublicReply,
  toPlainText,
  X_POST_LIMIT,
} from "@/channels/x/format";

const review = {
  serviceName: "Initial Consultation",
  providerName: "Eva Physio",
  date: "2026-11-13",
  dateLabel: "Friday 13 November 2026",
  startTime: "16:00",
  endTime: "16:30",
  timeZone: "Europe/Prague",
};

describe("X formatting", () => {
  it("formats availability, approval and confirmation as plain text", () => {
    expect(formatAvailability({ dateLabel: "Friday 13 November 2026", times: ["13:00", "13:30", "15:30", "16:00"] })).toBe(
      "Friday 13 November 2026:\n13:00, 13:30, 15:30, 16:00\n\nReply with your preferred time.",
    );
    expect(formatApprovalRequest({ review, guestName: "  John \n Smith ", expiresInMinutes: 10 })).toBe(
      [
        "Please confirm:",
        "",
        "Service: Initial Consultation",
        "Date: Friday 13 November 2026",
        "Time: 16:00",
        "Guest: John Smith",
        "",
        "Reply CONFIRM or CANCEL (valid for 10 minutes).",
      ].join("\n"),
    );
    expect(
      formatConfirmation({ ...review, reference: "IB12345A", guestName: "John Smith", status: "confirmed" }),
    ).toBe("Booking confirmed.\nReference: IB12345A\nFriday 13 November 2026, 16:00.");
  });

  it("strips Markdown and json-render fences", () => {
    expect(toPlainText("## Times\n**Friday**: *13:00* and `16:00`\n- one\n* two\n[Book](https://example.com)")).toBe(
      "Times\nFriday: 13:00 and 16:00\n• one\n• two\nBook (https://example.com)",
    );
    expect(toPlainText('Here you go\n```spec\n{"op":"add"}\n```\nBye')).toBe("Here you go\n\nBye");
  });

  it("keeps public replies within one post", () => {
    const long = `Yes! ${"We have free times on Friday afternoon. ".repeat(20)}`;
    const reply = formatPublicReply(long);
    expect(Array.from(reply).length).toBeLessThanOrEqual(X_POST_LIMIT);
    expect(reply.endsWith("…")).toBe(true);
    expect(formatPublicReply("Line one\n\nLine two")).toBe("Line one Line two");
  });

  it("clamps at a word boundary", () => {
    expect(clampText("short", 10)).toBe("short");
    expect(clampText("one two three four five", 12)).toBe("one two…");
  });
});

describe("X configuration", () => {
  it("is off by default", () => {
    expect(readXChannelConfig({})).toMatchObject({ ok: false, mode: "off" });
  });

  it("refuses the simulator in production", () => {
    expect(readXChannelConfig({ X_CHANNEL_MODE: "simulator", NODE_ENV: "production" })).toMatchObject({ ok: false });
    expect(readXChannelConfig({ X_CHANNEL_MODE: "simulator", VERCEL_ENV: "production" })).toMatchObject({ ok: false });
  });

  it("uses the simulated bot and the local fake X API in simulator mode", () => {
    const result = readXChannelConfig({ X_CHANNEL_MODE: "simulator", PORT: "3100", X_PUBLIC_REPLIES: "on" });
    expect(result).toEqual({
      ok: true,
      config: expect.objectContaining({
        mode: "simulator",
        publicReplies: true,
        botUserId: X_SIMULATOR.botUserId,
        apiBaseUrl: "http://localhost:3100/api/dev/x-sim/api",
      }),
    });
  });

  it("requires complete credentials for live mode, and keeps public replies off unless enabled", () => {
    expect(readXChannelConfig({ X_CHANNEL_MODE: "live", X_CONSUMER_SECRET: "s" })).toMatchObject({ ok: false });
    const live = readXChannelConfig({
      X_CHANNEL_MODE: "live",
      X_CONSUMER_SECRET: "s",
      X_CLIENT_ID: "c",
      X_REFRESH_TOKEN: "r",
      X_USER_ID: "123",
      X_USERNAME: "@MotionStudioBot",
    });
    expect(live).toEqual({
      ok: true,
      config: expect.objectContaining({ mode: "live", publicReplies: false, botUserName: "MotionStudioBot" }),
    });
  });
});

describe("X conversation helpers", () => {
  it("bounds history and starts it at a user message", () => {
    const messages: ModelMessage[] = Array.from({ length: 50 }, (_, i) =>
      i % 3 === 0 ? { role: "user", content: `u${i}` } : { role: "assistant", content: `a${i}` },
    );
    const bounded = boundXHistory(messages);
    expect(bounded.length).toBeLessThanOrEqual(MAX_X_HISTORY_MESSAGES);
    expect(bounded[0].role).toBe("user");
    expect(bounded.at(-1)).toEqual(messages.at(-1));
  });

  it("strips leading handles from mentions", () => {
    expect(stripLeadingHandles("@MotionStudioBot @friend Do you have Friday?")).toBe("Do you have Friday?");
    expect(stripLeadingHandles("Hi @MotionStudioBot")).toBe("Hi @MotionStudioBot");
  });
});

describe("Channel instructions", () => {
  const base = { now: new Date("2030-01-08T10:00:00Z"), timeZone: "Europe/Prague" };

  it("keeps the web approval-card rules for the website chat", () => {
    const web = bookingInstructions(base);
    expect(web).toContain("booking card");
    expect(web).not.toContain("CONFIRM");
  });

  it("gives X DMs text confirmation and X public replies no booking at all", () => {
    expect(bookingInstructions({ ...base, channel: "dm", platform: "x" })).toContain("reply CONFIRM or CANCEL");
    const publicRules = bookingInstructions({ ...base, channel: "public", botHandle: "MotionStudioBot" });
    expect(publicRules).toContain("Everything you write is public");
    expect(publicRules).toContain("send us a direct message (you are @MotionStudioBot)");
    expect(publicRules).not.toContain("createBooking");
  });
});

describe("MCP endpoint and llms.txt", () => {
  const saved = process.env.MCP_SERVER;
  afterEach(() => {
    if (saved === undefined) delete process.env.MCP_SERVER;
    else process.env.MCP_SERVER = saved;
  });

  it("is on by default and can be switched off", async () => {
    const { isMcpEnabled } = await import("@/assistants/runtime");
    expect(isMcpEnabled({})).toBe(true);
    expect(isMcpEnabled({ MCP_SERVER: "off" })).toBe(false);
    process.env.MCP_SERVER = "off";
    const route = await import("@/app/api/mcp/route");
    expect((await route.POST(new Request("https://example.test/api/mcp", { method: "POST", body: "{}" }))).status).toBe(404);
  });

  it("uses PUBLIC_SITE_URL for links when set, else the request origin", async () => {
    const { siteOrigin } = await import("@/assistants/runtime");
    const request = new Request("https://preview.example.test/api/mcp");
    expect(siteOrigin(request, { PUBLIC_SITE_URL: "https://studio.example.com/" })).toBe("https://studio.example.com");
    expect(siteOrigin(request, {})).toBe("https://preview.example.test");
  });

  it("describes the studio and the MCP endpoint in llms.txt", async () => {
    delete process.env.MCP_SERVER;
    const { GET } = await import("@/app/llms.txt/route");
    const text = await GET(new Request("https://studio.example.com/llms.txt")).text();
    expect(text).toContain("# Motion Studio");
    expect(text).toContain("https://studio.example.com/api/mcp");
    expect(text).toContain("request_booking does not book");
  });
});

describe("X webhook route", () => {
  const saved = process.env.X_CHANNEL_MODE;
  afterEach(() => {
    process.env.X_CHANNEL_MODE = saved;
    delete (globalThis as { __instantBookingX?: unknown }).__instantBookingX;
  });

  it("does not exist while the channel is off", async () => {
    process.env.X_CHANNEL_MODE = "off";
    delete (globalThis as { __instantBookingX?: unknown }).__instantBookingX;
    const route = await import("@/app/api/webhooks/x/route");
    expect((await route.GET(new Request("https://example.test/api/webhooks/x?crc_token=abcdefghijklmnop"))).status).toBe(404);
    expect((await route.POST(new Request("https://example.test/api/webhooks/x", { method: "POST", body: "{}" }))).status).toBe(404);
  });
});
