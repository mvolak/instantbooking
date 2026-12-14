/**
 * A verified user on a chat channel. Always derived from the platform's
 * authenticated event (never from message text), and only ever compared
 * within the same channel: an X identity says nothing about bookings made on
 * the website or on another channel (cross-channel linking is M7).
 */
export type ChannelPrincipal = {
  channel: "web" | "x" | "teams";
  externalUserId: string;
  externalTenantId?: string;
  threadId?: string;
};
