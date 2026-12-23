// An error the user reads in plain words, with what the provider said kept after a marker so the chat
// pane can fold it behind "Details". Errors cross the IPC boundary as text only, so the marker is the
// contract between the main process that writes them and the pane that reads them. Pure.

const DETAILS_MARK = '\n\nDetails: ';

export function withDetails(plain: string, raw: string): string {
  const detail = raw.trim();
  return detail === '' ? plain : `${plain}${DETAILS_MARK}${detail}`;
}

export function splitDetails(text: string): { text: string; detail: string | null } {
  const at = text.indexOf(DETAILS_MARK);
  if (at === -1) return { text, detail: null };
  return { text: text.slice(0, at), detail: text.slice(at + DETAILS_MARK.length) };
}
