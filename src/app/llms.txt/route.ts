import { isMcpEnabled, siteOrigin } from "@/assistants/runtime";

/**
 * /llms.txt: a short, plain-text description of the studio for AI assistants
 * and crawlers (llmstxt.org convention), pointing to the MCP endpoint.
 */
export function GET(request: Request): Response {
  const origin = siteOrigin(request);
  const mcp = isMcpEnabled()
    ? `
## For AI assistants

- MCP server (Streamable HTTP, no sign-in): ${origin}/api/mcp
  Tools: list_services, find_available_dates, find_available_slots, request_booking, check_booking_request.
- request_booking does not book. It returns a link where the guest confirms on this website; only that confirmation makes the booking.
`
    : "";
  const text = `# Motion Studio

> Physiotherapy studio in Prague. Personalized consultations, booked online. Times are in Europe/Prague.

- Website and booking: ${origin}/
- To book you need only the guest's name; no account, email, phone or payment.
${mcp}`;
  return new Response(text, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
