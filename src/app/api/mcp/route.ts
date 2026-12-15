import { handleMcpRequest, isMcpEnabled } from "@/assistants/runtime";

/**
 * MCP endpoint (Streamable HTTP, stateless) for AI assistants: services,
 * availability, and booking requests that the guest confirms on this website.
 * Set MCP_SERVER=off to disable it.
 */
async function handler(request: Request): Promise<Response> {
  if (!isMcpEnabled()) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return handleMcpRequest(request);
}

export { handler as GET, handler as POST, handler as DELETE };
