import "server-only";
import { generateText, isStepCount, type LanguageModel, type ModelMessage, type StopCondition } from "ai";
import type { BookingCapability } from "@/domain/booking";
import { describeUsage, MAX_AGENT_STEPS, withConversationCacheBreakpoint } from "./booking-agent";
import { bookingSystemMessages } from "./booking-instructions";
import { createBookingTools, type PreparedBooking } from "./booking-tools";

/**
 * The booking agent for message-based channels (X today). Same model
 * configuration, instructions, tools and limits as the web agent; only the
 * transport differs: a channel needs one finished text reply, not a UI stream.
 *
 * - `x-dm`: full booking conversation. createBooking only *prepares* a booking;
 *   the channel asks the guest to reply CONFIRM and books in trusted code.
 * - `x-public`: public replies. Only read-only tools exist, so the model cannot
 *   book or reveal bookings even if asked to.
 */
export type ChannelAgentMode = "x-dm" | "x-public";

export type ChannelAgentDeps = {
  model: LanguageModel;
  capability: BookingCapability;
  signingSecret: string;
  timeZone: string;
  horizonDays: number;
  now?: () => Date;
};

export type ChannelTurnInput = {
  mode: ChannelAgentMode;
  /** Conversation so far, ending with the guest's new message. */
  messages: ModelMessage[];
  /** Sealed booking credentials this principal has been granted (x-dm only). */
  sessionAccess?: readonly string[];
  /** Stores a prepared booking for confirmation (x-dm only). */
  prepareBooking?: (booking: PreparedBooking) => Promise<void>;
  botHandle?: string;
  abortSignal?: AbortSignal;
};

export type ChannelTurnResult = {
  /** The model's final text. Ignored by channels when a booking was prepared. */
  text: string;
  /** New model-facing messages of this turn (tool calls, results, text) for history. */
  responseMessages: ModelMessage[];
  /** Set when createBooking prepared a booking in this turn. */
  prepared?: PreparedBooking;
};

/** Tools a public reply may use: information only. */
const PUBLIC_TOOLS = ["listServices", "findAvailableDates", "findAvailableSlots"] as const;

export async function runChannelAgentTurn(deps: ChannelAgentDeps, input: ChannelTurnInput): Promise<ChannelTurnResult> {
  const now = deps.now ?? (() => new Date());
  let prepared: PreparedBooking | undefined;
  const isDm = input.mode === "x-dm";

  const { tools: allTools } = createBookingTools({
    capability: deps.capability,
    secret: deps.signingSecret,
    now,
    timeZone: deps.timeZone,
    horizonDays: deps.horizonDays,
    sessionAccess: isDm ? (input.sessionAccess ?? []) : [],
    confirmation: {
      mode: "text",
      prepare: async (booking) => {
        if (!isDm || !input.prepareBooking) throw new Error("Bookings cannot be prepared in this channel");
        await input.prepareBooking(booking);
        prepared = booking;
      },
    },
  });
  // Public replies get a tool set without any booking or lookup tool at all.
  const tools = isDm
    ? allTools
    : (Object.fromEntries(PUBLIC_TOOLS.map((name) => [name, allTools[name]])) as Pick<
        typeof allTools,
        (typeof PUBLIC_TOOLS)[number]
      >);

  // Once a booking is prepared the turn ends: the channel sends the exact
  // confirmation request itself instead of model-written text.
  const bookingPrepared: StopCondition<typeof tools> = () => prepared !== undefined;

  const result = await generateText({
    model: deps.model,
    instructions: bookingSystemMessages({
      now: now(),
      timeZone: deps.timeZone,
      channel: input.mode,
      botHandle: input.botHandle,
    }),
    messages: withConversationCacheBreakpoint(input.messages),
    tools,
    stopWhen: [isStepCount(MAX_AGENT_STEPS), bookingPrepared],
    maxOutputTokens: 1024,
    abortSignal: input.abortSignal,
    onStepEnd: ({ usage }) => {
      if (process.env.NODE_ENV === "development") console.info(`[x] step tokens: ${describeUsage(usage)}`);
    },
  });

  // All steps' messages (tool calls and results included), not just the last step's.
  return { text: result.text, responseMessages: result.responseMessages, prepared };
}
