// Told when a chat's row changed outside the chat's own events (a name made for it, or the user marked
// it in the window), so the window and paired phones list again. Quiet until the links run.

let listener: (() => void) | null = null;

export function onChatListChanged(next: (() => void) | null): void {
  listener = next;
}

export function chatListChanged(): void {
  listener?.();
}
