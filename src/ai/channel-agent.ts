import "server-only";
import { generateText, isStepCount, type LanguageModel, type ModelMessage, type StopCondition } from "ai";
import type { MessagingChannel } from "@/channels/principal";
import type { BookingCapability, SlotDetails } from "@/domain/booking";
import type { BookingMode } from "@/instance/config";
import { describeUsage, MAX_AGENT_STEPS, withConversationCacheBreakpoint } from "./booking-agent";
import { bookingSystemMessages } from "./booking-instructions";
import { createBookingTools, createHandoffTools, type BookingReview, type PreparedBooking } from "./booking-tools";

/**
 * The booking agent for message-based channels (X, Telegram). Same model
 * configuration, instructions, tools and limits as the web agent; only the
 * transport differs: a channel needs one finished text reply, not a UI stream.
 *
 * - `dm`, in-chat mode: full booking conversation. createBooking only
 *   *prepares* a booking; the channel asks the guest to reply CONFIRM and books
 *   in trusted code.
 * - `dm`, handoff mode: read tools plus openBookingForm. Nothing can be booked
 *   or looked up; the channel sends a server-built link to the site's form.
 * - `public`: public replies. Only read-only tools exist, so the model cannot
 *   book or reveal bookings even if asked to.
 */
export type ChannelAgentMode = "dm" | "public";

export type ChannelAgentDeps = {
  model: LanguageModel;
  capability: BookingCapability;
  signingSecret: string;
  timeZone: string;
  horizonDays: number;
  /** How a chosen slot is completed in `dm` mode. Defaults to `in-chat`. */
  bookingMode?: BookingMode;
  /** Same-site path of the prefilled booking form (required in handoff mode). */
  bookingFormPath?: (slot: SlotDetails) => string;
  now?: () => Date;
};

export type ChannelTurnInput = {
  mode: ChannelAgentMode;
  /** Which messaging platform the conversation is on (wording of the rules). */
  platform: MessagingChannel;
  /** Conversation so far, ending with the guest's new message. */
  messages: ModelMessage[];
  /** Sealed booking credentials this principal has been granted (dm, in-chat only). */
  sessionAccess?: readonly string[];
  /** Stores a prepared booking for confirmation (dm, in-chat only). */
  prepareBooking?: (booking: PreparedBooking) => Promise<void>;
  botHandle?: string;
  abortSignal?: AbortSignal;
};

/** A slot the guest chose in handoff mode: the channel sends the link itself. */
export type ChannelHandoff = { review: BookingReview; formUrl: string };

export type ChannelTurnResult = {
  /** The model's final text. Ignored by channels when a booking was prepared or handed off. */
  text: string;
  /** New model-facing messages of this turn (tool calls, results, text) for history. */
  responseMessages: ModelMessage[];
  /** Set when createBooking prepared a booking in this turn (in-chat mode). */
  prepared?: PreparedBooking;
  /** Set when openBookingForm accepted a slot in this turn (handoff mode). */
  handoff?: ChannelHandoff;
};

/** Tools a public reply may use: information only. */
const PUBLIC_TOOLS = ["listServices", "findAvailableDates", "findAvailableSlots"] as const;

export async function runChannelAgentTurn(deps: ChannelAgentDeps, input: ChannelTurnInput): Promise<ChannelTurnResult> {
  const now = deps.now ?? (() => new Date());
  const isDm = input.mode === "dm";
  const bookingMode = isDm ? (deps.bookingMode ?? "in-chat") : "in-chat";
  let prepared: PreparedBooking | undefined;
  let handoff: ChannelHandoff | undefined;

  const tools = bookingMode === "handoff" ? handoffTools() : inChatTools();

  function inChatTools() {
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
    if (isDm) return allTools;
    return Object.fromEntries(PUBLIC_TOOLS.map((name) => [name, allTools[name]])) as Pick<
      typeof allTools,
      (typeof PUBLIC_TOOLS)[number]
    >;
  }

  function handoffTools() {
    if (!deps.bookingFormPath) throw new Error("Handoff mode needs bookingFormPath");
    return createHandoffTools({
      backend: deps.capability,
      now,
      timeZone: deps.timeZone,
      horizonDays: deps.horizonDays,
      bookingFormPath: deps.bookingFormPath,
      // The channel sends the server-built link; the model never sees the URL.
      onHandoff: (accepted) => {
        handoff = accepted;
      },
    }).tools;
  }

  // Once a booking is prepared or handed off the turn ends: the channel sends
  // the exact confirmation request or link itself instead of model-written text.
  const finished: StopCondition<typeof tools> = () => prepared !== undefined || handoff !== undefined;

  const result = await generateText({
    model: deps.model,
    instructions: bookingSystemMessages({
      now: now(),
      timeZone: deps.timeZone,
      channel: input.mode,
      platform: input.platform,
      bookingMode,
      botHandle: input.botHandle,
    }),
    messages: withConversationCacheBreakpoint(input.messages),
    tools,
    stopWhen: [isStepCount(MAX_AGENT_STEPS), finished],
    maxOutputTokens: 1024,
    abortSignal: input.abortSignal,
    onStepEnd: ({ usage }) => {
      if (process.env.NODE_ENV === "development") console.info(`[${input.platform}] step tokens: ${describeUsage(usage)}`);
    },
  });

  // All steps' messages (tool calls and results included), not just the last step's.
  return { text: result.text, responseMessages: result.responseMessages, prepared, handoff };
}
