/**
 * True while the user types in a text field. A session that comes into view (a chat's session the
 * agent just opened beside the chat, a tab switch) takes the keyboard only when this is false, so it
 * never takes it from the message box.
 */
export function isTypingInField(): boolean {
  const active = document.activeElement as HTMLElement | null;
  return active?.tagName === "INPUT" || active?.tagName === "TEXTAREA" || active?.isContentEditable === true;
}
