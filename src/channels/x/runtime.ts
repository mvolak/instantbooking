import "server-only";
import { createPostgresState } from "@chat-adapter/state-pg";
import type { LanguageModel } from "ai";
import { runChannelAgentTurn } from "@/ai/channel-agent";
import { readChatConfig, SEARCH_HORIZON_DAYS, STUDIO_TIMEZONE } from "@/ai/config";
import { createLanguageModel } from "@/ai/model";
import { getBookingCapability } from "@/infrastructure/booking-capability";
import { createChannelRepository } from "@/infrastructure/db/channel-repository";
import { getSql } from "@/infrastructure/db/client";
import { createBookingApprovals } from "../booking-approvals";
import { createXBot, type XBot } from "./bot";
import { readXChannelConfig, type XChannelConfig } from "./config";
import { createXConversation } from "./conversation";

type XRuntime = { bot: XBot; config: XChannelConfig };

const globalForX = globalThis as typeof globalThis & { __instantBookingX?: XRuntime | null };

/**
 * The production-wired X channel, or null when it is switched off or not
 * configured. Built once per server instance.
 */
export function getXChannel(): XRuntime | null {
  if (globalForX.__instantBookingX !== undefined) return globalForX.__instantBookingX;

  const x = readXChannelConfig();
  const chat = readChatConfig();
  if (!x.ok || !chat.ok) {
    if (x.ok || x.mode !== "off") {
      console.warn(`[x] channel disabled: ${!x.ok ? x.reason : `missing ${!chat.ok ? chat.missing.join(", ") : ""}`}`);
    }
    globalForX.__instantBookingX = null;
    return null;
  }

  const capability = getBookingCapability();
  const repository = createChannelRepository(getSql());
  const signingSecret = chat.config.signingSecret;
  const model: LanguageModel = createLanguageModel(chat.config);

  const conversation = createXConversation({
    repository,
    approvals: createBookingApprovals({ repository, capability, signingSecret }),
    runAgent: (input) =>
      runChannelAgentTurn(
        { model, capability, signingSecret, timeZone: STUDIO_TIMEZONE, horizonDays: SEARCH_HORIZON_DAYS },
        input,
      ),
    botUserName: x.config.botUserName,
    publicReplies: x.config.publicReplies,
  });

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  const bot = createXBot({
    config: x.config,
    // Tables come from the Supabase migration, not from the adapter at runtime.
    state: createPostgresState({ url, autoCreateSchema: false }),
    conversation,
  });

  globalForX.__instantBookingX = { bot, config: x.config };
  return globalForX.__instantBookingX;
}
