export { openedSessionId } from "../../electron/services/chats/chat-sessions";

/** How many open sessions a chat owns. */
export function chatSessionCount(sessions: readonly { readonly openedBy: { readonly kind: string; readonly chatId?: string } }[], chatId: string): number {
  return sessions.filter((s) => s.openedBy.kind === "chat" && s.openedBy.chatId === chatId).length;
}

export interface SessionsByChat<S> {
  /** Each listed chat's sessions, in the order they opened. */
  readonly byChat: ReadonlyMap<string, readonly S[]>;
  /** Sessions the user or an outside agent opened, and a chat's whose chat the list does not show. */
  readonly others: readonly S[];
}

/** Sorts the open sessions under the chats the list shows; every session lands in exactly one place. */
export function sessionsByChat<S extends { readonly openedBy: { readonly kind: string; readonly chatId?: string } }>(
  sessions: readonly S[],
  listedChats: ReadonlySet<string>,
): SessionsByChat<S> {
  const byChat = new Map<string, S[]>();
  const others: S[] = [];
  for (const session of sessions) {
    const chatId = session.openedBy.kind === "chat" ? session.openedBy.chatId : undefined;
    if (chatId && listedChats.has(chatId)) byChat.set(chatId, [...(byChat.get(chatId) ?? []), session]);
    else others.push(session);
  }
  return { byChat, others };
}
