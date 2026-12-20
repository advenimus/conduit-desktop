// Told when a chat's row changed outside the chat's own events (a name made for it, or the user marked
// it in the window), so the window, the tray and paired phones show it again. Quiet until they listen.

const listeners = new Set<() => void>();

export function onChatListChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function chatListChanged(): void {
  for (const listener of [...listeners]) listener();
}
