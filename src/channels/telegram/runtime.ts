import "server-only";
import { instance } from "@/instance/config";
import { readChannelRuntimeBase } from "../channel-runtime";
import { createDmConversation } from "../dm-conversation";
import { DM_MESSAGES_EN } from "../text-format";
import { createTelegramBot, type TelegramBot } from "./bot";
import { readTelegramChannelConfig, type TelegramChannelConfig } from "./config";

type TelegramRuntime = TelegramBot & { config: TelegramChannelConfig };

const globalForTelegram = globalThis as typeof globalThis & {
  __instantBookingTelegram?: TelegramRuntime | null;
  __instantBookingTelegramPolling?: Promise<void>;
};

/**
 * The production-wired Telegram channel, or null when it is switched off or
 * not configured. Built once per server instance.
 */
export function getTelegramChannel(): TelegramRuntime | null {
  if (globalForTelegram.__instantBookingTelegram !== undefined) return globalForTelegram.__instantBookingTelegram;

  const telegram = readTelegramChannelConfig();
  const base = telegram.ok ? readChannelRuntimeBase() : null;
  if (!telegram.ok || !base?.ok) {
    if (telegram.ok || telegram.mode !== "off") {
      console.warn(`[telegram] channel disabled: ${!telegram.ok ? telegram.reason : base && !base.ok ? base.reason : ""}`);
    }
    globalForTelegram.__instantBookingTelegram = null;
    return null;
  }

  const { base: shared } = base;
  const conversation = createDmConversation({
    channel: "telegram",
    repository: shared.repository,
    approvals: shared.approvals,
    runAgent: shared.runAgent,
    absoluteUrl: shared.absoluteUrl,
    botHandle: telegram.config.botUserName,
    messages: {
      ...DM_MESSAGES_EN,
      welcome: `Hi! I'm the booking assistant of ${instance.name}. Ask me about services or free appointment times.`,
    },
  });

  const bot = createTelegramBot({ config: telegram.config, state: shared.state(), conversation });
  globalForTelegram.__instantBookingTelegram = { ...bot, config: telegram.config };
  return globalForTelegram.__instantBookingTelegram;
}

/**
 * Development only (`TELEGRAM_CHANNEL_MODE=polling`): starts fetching updates
 * with getUpdates in this long-running server process. Called once from
 * instrumentation; a no-op in every other mode.
 */
export function startTelegramPolling(): Promise<void> | undefined {
  const channel = getTelegramChannel();
  if (!channel || channel.config.mode !== "polling") return undefined;
  globalForTelegram.__instantBookingTelegramPolling ??= channel.bot
    .initialize()
    .then(() => console.info(`[telegram] polling as @${channel.config.botUserName}`))
    .catch((error: unknown) => {
      console.error("[telegram] polling failed to start:", error instanceof Error ? error.message : String(error));
    });
  return globalForTelegram.__instantBookingTelegramPolling;
}
