// A chat's one name, read at the moment it is shown or sent: the user's own name, else the name made
// from its first message, else that message. Every place that names a chat outside its list row (a
// question, a notification, the tray, a session's opener, a paired phone's question) asks here, so a
// rename or a made name shows everywhere. The saved chats set the source as they open; until then the
// name the caller already had stands.

let source: ((chatId: string) => string | null) | null = null;

export function setChatTitleSource(next: ((chatId: string) => string | null) | null): void {
  source = next;
}

export function chatTitleNow(chatId: string, fallback: string): string {
  return source?.(chatId) ?? fallback;
}
