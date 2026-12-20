/** Message-based channels with their own adapter and webhook (not the website chat). */
export type MessagingChannel = "x" | "telegram";

/**
 * A verified user on a chat channel. Always derived from the platform's
 * authenticated event (never from message text), and only ever compared
 * within the same channel: an X or Telegram identity says nothing about
 * bookings made on the website or on another channel (cross-channel linking
 * is M7).
 */
export type ChannelPrincipal = {
  channel: "web" | MessagingChannel | "teams";
  externalUserId: string;
  externalTenantId?: string;
  threadId?: string;
};
