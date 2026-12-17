import "server-only";
import {
  convertToModelMessages,
  InvalidToolApprovalError,
  InvalidToolApprovalSignatureError,
  isStepCount,
  streamText,
  toUIMessageStream,
  type InferUITools,
  type LanguageModel,
  type LanguageModelUsage,
  type ModelMessage,
  type UIMessage,
} from "ai";
import type { BookingCapability, SlotDetails } from "@/domain/booking";
import type { BookingDataParts } from "@/genui/data-parts";
import { GENERATIVE_UI_INSTRUCTIONS } from "@/genui/prompt";
import { withGenerativeUI } from "@/genui/stream";
import type { BookingMode } from "@/instance/config";
import { bookingSystemMessages } from "./booking-instructions";
import {
  createBookingTools,
  createHandoffTools,
  type BookingTools,
  type CreateBookingOutput,
  type HandoffTools,
} from "./booking-tools";
import { toolApprovalSecret } from "./secrets";

/**
 * Every tool the web agent can have. A conversation only ever contains the
 * tools of its booking mode: `in-chat` (createBooking, getBooking,
 * listMyBookings) or `handoff` (openBookingForm), plus the shared read tools.
 */
export type AgentTools = BookingTools & Pick<HandoffTools, "openBookingForm">;

export type BookingUIMessage = UIMessage<never, BookingDataParts, InferUITools<AgentTools>>;

/** Generative UI rule for handoff mode, where createBooking and the booking lookups do not exist. */
const HANDOFF_UI_NOTE =
  "- In this conversation booking happens in the site's booking form: there is no createBooking, getBooking or listMyBookings, and no BookingDetails or BookingList. When you call openBookingForm the app shows its own card with a button to the form; do not build UI for it.";

/** Model steps per request (each step = one model call, possibly with tool calls). */
export const MAX_AGENT_STEPS = 6;

export type BookingAgentDeps = {
  model: LanguageModel;
  capability: BookingCapability;
  signingSecret: string;
  timeZone: string;
  horizonDays: number;
  now?: () => Date;
  /** Defaults to `in-chat`. */
  bookingMode?: BookingMode;
  /** Handoff mode: same-site path of the booking form prefilled with a slot. */
  bookingFormPath?: (slot: SlotDetails) => string;
};

/**
 * Runs one conversational turn: the model interprets the conversation and calls
 * booking tools; the result streams back as UI message chunks for `useChat`.
 */
export async function streamBookingAgent(
  deps: BookingAgentDeps,
  { messages, abortSignal }: { messages: BookingUIMessage[]; abortSignal?: AbortSignal },
) {
  const now = deps.now ?? (() => new Date());
  const bookingMode = deps.bookingMode ?? "in-chat";
  const { tools, refineToolInput, toolApproval } = agentTools(deps, bookingMode, now, messages);

  const result = streamText({
    model: deps.model,
    // Tool definitions and the stable instructions are cached (see bookingSystemMessages).
    instructions: bookingSystemMessages({
      now: now(),
      timeZone: deps.timeZone,
      extra: bookingMode === "handoff" ? `${GENERATIVE_UI_INSTRUCTIONS}\n${HANDOFF_UI_NOTE}` : GENERATIVE_UI_INSTRUCTIONS,
      bookingMode,
    }),
    messages: withConversationCacheBreakpoint(
      await convertToModelMessages(messages, {
        tools,
        ignoreIncompleteToolCalls: true,
        // Generated UI is presentation only and is not replayed to the model. A
        // slot picked in that UI reaches it as its authoritative id.
        convertDataPart: (part) =>
          part.type === "data-slotSelection" ? { type: "text", text: `Selected slot: ${(part.data as { slotId: string }).slotId}` } : undefined,
      }),
    ),
    tools,
    toolApproval,
    experimental_refineToolInput: refineToolInput,
    // Approvals are HMAC-signed when issued and verified when they come back,
    // so a client cannot fabricate or alter an approved booking.
    experimental_toolApprovalSecret: toolApprovalSecret(deps.signingSecret),
    stopWhen: isStepCount(MAX_AGENT_STEPS),
    // Room for a short reply plus a generated UI spec.
    maxOutputTokens: 2048,
    abortSignal,
    onStepEnd: ({ usage }) => {
      if (process.env.NODE_ENV === "development") console.info(`[chat] step tokens: ${describeUsage(usage)}`);
    },
  });

  const uiStream = toUIMessageStream<AgentTools, BookingUIMessage>({
    stream: result.stream,
    tools,
    originalMessages: messages,
    onError: publicErrorMessage,
  });
  // Spec fences in the model's text become `data-spec` patch parts, which are
  // then validated against the catalog before anything reaches the browser.
  return withGenerativeUI(uiStream);
}

/**
 * The tools for the booking mode. Handoff mode has no approval step: its only
 * action opens the site's booking form, where the guest confirms. Both sets are typed as
 * `AgentTools` for the UI message type; the model is only ever given the tools
 * that actually exist in the mode.
 */
function agentTools(deps: BookingAgentDeps, bookingMode: BookingMode, now: () => Date, messages: BookingUIMessage[]) {
  if (bookingMode === "handoff") {
    if (!deps.bookingFormPath) throw new Error("Handoff mode needs bookingFormPath");
    const { tools } = createHandoffTools({
      backend: deps.capability,
      now,
      timeZone: deps.timeZone,
      horizonDays: deps.horizonDays,
      bookingFormPath: deps.bookingFormPath,
    });
    return { tools: tools as unknown as AgentTools, refineToolInput: undefined, toolApproval: undefined };
  }
  const inChat = createBookingTools({
    capability: deps.capability,
    secret: deps.signingSecret,
    now,
    timeZone: deps.timeZone,
    horizonDays: deps.horizonDays,
    sessionAccess: collectSessionAccess(messages),
  });
  return { ...inChat, tools: inChat.tools as AgentTools };
}

/**
 * Marks the end of the conversation so far as a prompt-cache breakpoint. A
 * turn often takes several model steps (tool call, then the reply); each step
 * after the first then reads the whole conversation from the cache.
 */
export function withConversationCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
  const last = messages.at(-1);
  if (!last) return messages;
  const marked = {
    ...last,
    providerOptions: {
      ...last.providerOptions,
      anthropic: { ...last.providerOptions?.anthropic, cacheControl: { type: "ephemeral" } },
    },
  } as ModelMessage;
  return [...messages.slice(0, -1), marked];
}

/** For example "input 9120 (cache read 8402, cache write 0), output 212". */
export function describeUsage(usage: LanguageModelUsage): string {
  const { cacheReadTokens = 0, cacheWriteTokens = 0 } = usage.inputTokenDetails ?? {};
  return `input ${usage.inputTokens ?? 0} (cache read ${cacheReadTokens}, cache write ${cacheWriteTokens}), output ${usage.outputTokens ?? 0}`;
}

/** Sealed booking credentials from earlier `createBooking` results in this conversation. */
export function collectSessionAccess(messages: BookingUIMessage[]): string[] {
  const sealed: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      if (part.type !== "tool-createBooking" || part.state !== "output-available") continue;
      const output = part.output as CreateBookingOutput | undefined;
      if (output?.status === "confirmed" && typeof output.access === "string") sealed.push(output.access);
    }
  }
  return sealed.slice(-10);
}

/** Error text safe to show to visitors. Internal details are only logged on the server. */
export function publicErrorMessage(error: unknown): string {
  if (InvalidToolApprovalSignatureError.isInstance(error) || InvalidToolApprovalError.isInstance(error)) {
    return "That confirmation could not be verified, so nothing was booked. Please ask again.";
  }
  console.error("[chat] agent error:", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  return "Sorry, the booking assistant is unavailable right now. You can still book with the form above.";
}
