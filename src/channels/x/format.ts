import { clampText, DM_MESSAGES_EN, toPlainText } from "../text-format";

/**
 * X-specific presentation. X has no cards or buttons; private chats use the
 * shared plain-text formatting in `../text-format`, public replies are one
 * short post.
 */
export {
  clampText,
  formatApprovalRequest,
  formatAvailability,
  formatConfirmation,
  formatDmReply,
  toPlainText,
} from "../text-format";

/** X post limit (characters, weighted counting simplified to code points). */
export const X_POST_LIMIT = 280;
/** X DM limit is 10,000 characters; booking replies stay far below it. */
export const X_DM_LIMIT = 10_000;

/** The private-chat replies on X (the shared English set). */
export const X_MESSAGES = DM_MESSAGES_EN;

/** One public post. Leading @handles are left to the adapter's reply threading. */
export function formatPublicReply(text: string): string {
  return clampText(toPlainText(text).replace(/\s*\n+\s*/g, " "), X_POST_LIMIT);
}
