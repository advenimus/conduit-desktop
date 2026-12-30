import { useSyncExternalStore } from "react";
import { IconButton, IconSlot, InlineNote } from "@conduit/design-system";

/** The tip's words; on screen the More button's glyph sits before "More". */
export const REWIND_TIP = "Rewind from More on any of your messages";

const TIP_SEEN_KEY = "conduit.chat.rewindTipSeen";
const listeners = new Set<() => void>();

function tipSeen(): boolean {
  try {
    return window.localStorage.getItem(TIP_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The tip is done with: the user closed it, or rewound and so knows the way already. */
export function markRewindTipSeen(): void {
  try {
    window.localStorage.setItem(TIP_SEEN_KEY, "1");
  } catch (err) {
    console.warn("[chat] could not remember the rewind tip", err);
  }
  for (const listener of listeners) listener();
}

/** The one-time tip about rewinding, until the user closes it or rewinds. */
export default function RewindTip() {
  const seen = useSyncExternalStore(subscribe, tipSeen);
  if (seen) return null;
  return (
    <InlineNote data-cv-chat-rewind-tip="" icon="infoCircle" action={<IconButton icon="close" label="Close tip" size="sm" className="-mr-1" onClick={markRewindTipSeen} />}>
      Rewind from <IconSlot icon="ellipsis" className="inline align-text-bottom" /> More on any of your messages
    </InlineNote>
  );
}
