export { openedSessionId } from "../../electron/services/chats/chat-sessions";

/** How many open sessions a chat owns. */
export function chatSessionCount(sessions: readonly { readonly openedBy: { readonly kind: string; readonly chatId?: string } }[], chatId: string): number {
  return sessions.filter((s) => s.openedBy.kind === "chat" && s.openedBy.chatId === chatId).length;
}
