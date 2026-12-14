/**
 * One-time OAuth 2.0 (PKCE) login for the X bot account.
 *
 *   X_CLIENT_ID=... [X_CLIENT_SECRET=...] node scripts/x-oauth.mts
 *
 * Opens nothing by itself: it prints an authorization URL. Open it in a browser
 * where you are logged in as the BOT account, approve, and the local callback
 * (http://127.0.0.1:8080/callback, register it in the X console) receives the
 * code. The script then prints the lines for .env.local.
 *
 * Run it in your own terminal: the output contains secrets. Nothing is written
 * to disk.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

// What the bot uses: read mentions, reply, read/send DMs, identify itself, refresh tokens.
// (The adapter docs also list like.write and media.write; this bot neither likes nor uploads.)
const SCOPES = ["tweet.read", "tweet.write", "users.read", "dm.read", "dm.write", "offline.access"];
const REDIRECT_URI = process.env.X_REDIRECT_URI ?? "http://127.0.0.1:8080/callback";
const clientId = process.env.X_CLIENT_ID;
const clientSecret = process.env.X_CLIENT_SECRET;
if (!clientId) {
  console.error("Set X_CLIENT_ID (OAuth 2.0 Client ID from the X developer console).");
  process.exit(1);
}

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const state = randomBytes(16).toString("base64url");
const authorize = new URL("https://x.com/i/oauth2/authorize");
authorize.search = new URLSearchParams({
  response_type: "code",
  client_id: clientId,
  redirect_uri: REDIRECT_URI,
  scope: SCOPES.join(" "),
  state,
  code_challenge: challenge,
  code_challenge_method: "S256",
}).toString();

const redirect = new URL(REDIRECT_URI);
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", REDIRECT_URI);
  if (url.pathname !== redirect.pathname) return void res.writeHead(404).end();
  if (url.searchParams.get("state") !== state || !url.searchParams.get("code")) {
    res.writeHead(400).end("Invalid callback (state mismatch or missing code).");
    return;
  }
  try {
    const tokens = await exchange(url.searchParams.get("code")!);
    const me = (await (
      await fetch("https://api.x.com/2/users/me", { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    ).json()) as { data?: { id: string; username: string } };
    res.writeHead(200, { "content-type": "text/plain" }).end("Done. Return to the terminal.");
    console.log("\nGranted scopes:", tokens.scope);
    if (!tokens.refresh_token) console.warn("No refresh token returned: is offline.access enabled for the app?");
    console.log("\nAdd to .env.local (never commit it):\n");
    console.log(`X_CLIENT_ID=${clientId}`);
    if (clientSecret) console.log("X_CLIENT_SECRET=<the client secret you used>");
    console.log(`X_REFRESH_TOKEN=${tokens.refresh_token ?? ""}`);
    console.log(`X_USER_ID=${me.data?.id ?? "<GET /2/users/me failed>"}`);
    console.log(`X_USERNAME=${me.data?.username ?? ""}`);
    console.log(
      "\nThe access token expires in about 2 hours; the adapter refreshes it from X_REFRESH_TOKEN and stores the rotated token (set X_ENCRYPTION_KEY to encrypt it).",
    );
  } catch (error) {
    res.writeHead(500).end("Token exchange failed; see the terminal.");
    console.error(error instanceof Error ? error.message : error);
  } finally {
    server.close();
  }
});

async function exchange(code: string) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (clientSecret) headers.authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
  else body.set("client_id", clientId!);
  const response = await fetch("https://api.x.com/2/oauth2/token", { method: "POST", headers, body });
  if (!response.ok) throw new Error(`Token exchange failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as { access_token: string; refresh_token?: string; scope?: string };
}

server.listen(Number(redirect.port || 80), redirect.hostname, () => {
  console.log("1. Log in to x.com as the BOT account in your browser.");
  console.log(`2. Open this URL and approve (scopes: ${SCOPES.join(", ")}):\n\n${authorize}\n`);
  console.log(`Waiting for the callback on ${REDIRECT_URI} …`);
});
