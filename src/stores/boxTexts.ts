import { putBack, type Draft, type Returned } from "../lib/putBack";

/** The unsent text of each chat's message box. */
export interface BoxTexts {
  /** What the user typed in the message box and did not send, by chat ("new" for a new chat). */
  composerDrafts: Record<string, string>;
  /** The messages put back at the front of those texts, by chat. */
  returned: Record<string, readonly Returned[]>;
}

export const draftOf = (s: BoxTexts, key: string): Draft => ({ text: s.composerDrafts[key] ?? "", returned: s.returned[key] ?? [] });

/** The unsent texts with a message put back in a chat's box, shown or not. */
export function withPutBack(s: BoxTexts, key: string, message: Returned): BoxTexts {
  const { text, returned } = putBack(draftOf(s, key), message);
  return { composerDrafts: { ...s.composerDrafts, [key]: text }, returned: { ...s.returned, [key]: returned } };
}
