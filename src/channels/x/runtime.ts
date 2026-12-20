import "server-only";
import { readChannelRuntimeBase } from "../channel-runtime";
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
  const base = x.ok ? readChannelRuntimeBase() : null;
  if (!x.ok || !base?.ok) {
    if (x.ok || x.mode !== "off") {
      console.warn(`[x] channel disabled: ${!x.ok ? x.reason : base && !base.ok ? base.reason : ""}`);
    }
    globalForX.__instantBookingX = null;
    return null;
  }

  const { base: shared } = base;
  const conversation = createXConversation({
    repository: shared.repository,
    approvals: shared.approvals,
    runAgent: shared.runAgent,
    absoluteUrl: shared.absoluteUrl,
    botUserName: x.config.botUserName,
    publicReplies: x.config.publicReplies,
  });

  const bot = createXBot({ config: x.config, state: shared.state(), conversation });
  globalForX.__instantBookingX = { bot, config: x.config };
  return globalForX.__instantBookingX;
}
