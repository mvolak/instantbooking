/**
 * Conversational agent configuration, read from the server environment only.
 * Nothing here is ever sent to the browser.
 */

import { instance } from "@/instance/config";

/** Economical, tool-capable default model, addressed through Vercel AI Gateway. */
export const DEFAULT_BOOKING_MODEL = "anthropic/claude-haiku-5.5";

/** The same default model, addressed directly on the Anthropic API. */
export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";

/** Studio timezone used to interpret "today", "Thursday", "afternoon"… (from the instance config). */
export const STUDIO_TIMEZONE = instance.timeZone;

/** How far ahead the agent may search (days, including today). */
export const SEARCH_HORIZON_DAYS = instance.horizonDays;

/**
 * Where model calls go: `anthropic` calls the Anthropic API directly with
 * `ANTHROPIC_API_KEY`; `gateway` goes through Vercel AI Gateway.
 */
export type ModelProvider = "anthropic" | "gateway";

export type ChatConfig = {
  provider: ModelProvider;
  /**
   * Model id for the provider: an Anthropic id such as `claude-haiku-5-5`, or
   * an AI Gateway id such as `anthropic/claude-haiku-5.5`.
   */
  model: string;
  /**
   * Server secret (≥ 32 chars) used to sign tool approvals, derive idempotency
   * keys and seal booking credentials. Must be identical on every instance.
   */
  signingSecret: string;
};

export type ChatConfigResult = { ok: true; config: ChatConfig } | { ok: false; missing: string[] };

/**
 * Reads the agent configuration. Missing configuration disables only the chat;
 * the rest of the site keeps working.
 *
 * `ANTHROPIC_API_KEY` takes precedence: when it is set, the chat calls Anthropic
 * directly. Otherwise it uses Vercel AI Gateway, which authenticates with
 * `AI_GATEWAY_API_KEY` or, on Vercel, the deployment's OIDC token.
 */
export function readChatConfig(env: Record<string, string | undefined> = process.env): ChatConfigResult {
  const missing: string[] = [];
  const provider: ModelProvider = env.ANTHROPIC_API_KEY ? "anthropic" : "gateway";
  if (provider === "gateway" && !env.AI_GATEWAY_API_KEY && !env.VERCEL_OIDC_TOKEN) {
    missing.push("ANTHROPIC_API_KEY or AI_GATEWAY_API_KEY");
  }

  const override = env.BOOKING_AI_MODEL?.trim();
  let model: string;
  if (provider === "anthropic") {
    const id = override ? toAnthropicModelId(override) : DEFAULT_ANTHROPIC_MODEL;
    if (id === null) missing.push("BOOKING_AI_MODEL (an Anthropic model id when ANTHROPIC_API_KEY is set)");
    model = id ?? "";
  } else {
    model = override || DEFAULT_BOOKING_MODEL;
  }

  const signingSecret = env.CHAT_SIGNING_SECRET ?? "";
  if (signingSecret.length < 32) missing.push("CHAT_SIGNING_SECRET");
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, config: { provider, model, signingSecret } };
}

/**
 * Accepts an Anthropic model id (`claude-haiku-5-5`) or its AI Gateway form
 * (`anthropic/claude-haiku-5.5`), so one `BOOKING_AI_MODEL` works with both
 * providers. Returns null for another provider's model.
 */
export function toAnthropicModelId(id: string): string | null {
  if (!id.includes("/")) return id;
  if (!id.startsWith("anthropic/")) return null;
  return id.slice("anthropic/".length).replaceAll(".", "-");
}
