import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/booking-requests/route";
import { createBookingRequests } from "@/assistants/booking-requests";
import { createBookingCapability } from "@/domain/booking";
import { createBookingRepository } from "@/infrastructure/db/booking-repository";
import { createBookingRequestRepository } from "@/infrastructure/db/booking-request-repository";
import { createTestSql, fixtures } from "../helpers/db";

let sql: Sql;
let fx: ReturnType<typeof fixtures>;
let slotId: string;

beforeAll(() => {
  sql = createTestSql();
  fx = fixtures(sql);
});
afterAll(async () => {
  await sql.end();
});
beforeEach(async () => {
  const providerId = await fx.provider();
  const serviceId = await fx.service({ name: "Initial Consultation" });
  // Far in the future, so the route's real clock sees it as bookable.
  slotId = await fx.slot({ serviceId, providerId, startsAt: "2099-06-05T08:00:00Z" });
});
afterEach(async () => {
  await fx.cleanup();
});

const post = (body: unknown) =>
  POST(
    new Request("https://studio.test/api/booking-requests", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250)}` },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/booking-requests", () => {
  it("views, confirms once and reports the reference", async () => {
    const capability = createBookingCapability({ repository: createBookingRepository(sql) });
    const requests = createBookingRequests({ repository: createBookingRequestRepository(sql), capability });
    const prepared = await requests.prepare("mcp", slotId, "Jana Novak");
    if (prepared.kind !== "prepared") throw new Error(prepared.kind);

    const view = await post({ action: "view", token: prepared.token });
    expect(view.status).toBe(200);
    expect((await view.json()).data).toMatchObject({ status: "pending", guestName: "Jana Novak" });

    const confirm = await post({ action: "confirm", token: prepared.token });
    expect(confirm.status).toBe(200);
    const body = await confirm.json();
    expect(body.data).toMatchObject({ kind: "confirmed", guestName: "Jana Novak" });
    expect(JSON.stringify(body)).not.toMatch(/managementToken/i);

    const again = await post({ action: "cancel", token: prepared.token });
    expect((await again.json()).data).toEqual({ kind: "not_cancellable" });
  });

  it("returns 404 for unknown tokens and 400 for malformed bodies", async () => {
    expect((await post({ action: "confirm", token: "A".repeat(43) })).status).toBe(404);
    expect((await post({ action: "delete", token: "x" })).status).toBe(400);
  });
});
