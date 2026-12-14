import { getDevSimulator } from "@/channels/x/simulator/dev-simulator";

/** Fake X API v2 for the simulator (X_CHANNEL_MODE=simulator only). */
async function handle(request: Request): Promise<Response> {
  const sim = getDevSimulator();
  if (!sim) return new Response("Not found", { status: 404 });
  return sim.api.handle(request);
}

export { handle as GET, handle as POST, handle as DELETE };
