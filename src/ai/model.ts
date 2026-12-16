import "server-only";
import { createAnthropic, type AnthropicProvider } from "@ai-sdk/anthropic";
import type { LanguageModel } from "ai";
import type { ChatConfig } from "./config";

let anthropic: AnthropicProvider | undefined;

/**
 * Resolves the configured model. `anthropic` calls the Anthropic API directly
 * (the provider reads `ANTHROPIC_API_KEY` from the server environment); a plain
 * model id string is routed through Vercel AI Gateway by the AI SDK.
 */
export function createLanguageModel({ provider, model }: Pick<ChatConfig, "provider" | "model">): LanguageModel {
  if (provider === "anthropic") {
    anthropic ??= createAnthropic();
    return anthropic(model);
  }
  return model;
}
