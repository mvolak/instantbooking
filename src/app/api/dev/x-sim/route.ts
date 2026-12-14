import { z } from "zod";
import { getDevSimulator, resetSimulator, sendSimulated } from "@/channels/x/simulator/dev-simulator";
import { SIM_USERS } from "@/channels/x/simulator/events";

/** Simulator control (X_CHANNEL_MODE=simulator only): state, send, reset. */

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(): Promise<Response> {
  const sim = getDevSimulator();
  if (!sim) return notFound();
  return Response.json(
    {
      bot: { id: sim.config.botUserId, username: sim.config.botUserName },
      publicReplies: sim.config.publicReplies,
      users: SIM_USERS,
      inbound: sim.inbound,
      outbound: sim.api.outbound(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"),
    user: z.enum(["alice", "bob"]),
    kind: z.enum(["dm", "mention"]),
    text: z.string().trim().min(1).max(2_000),
    deliveries: z.number().int().min(1).max(3).default(1),
  }),
  z.object({ action: z.literal("reset") }),
]);

export async function POST(request: Request): Promise<Response> {
  const sim = getDevSimulator();
  if (!sim) return notFound();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  if (parsed.data.action === "reset") {
    await resetSimulator(sim);
    return Response.json({ ok: true });
  }
  const statuses = await sendSimulated(sim, parsed.data);
  return Response.json({ ok: true, webhookStatuses: statuses });
}
