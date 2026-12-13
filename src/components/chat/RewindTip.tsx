import { useState } from "react";
import { IconButton, IconSlot } from "../ui";

export const REWIND_TIP = "Rewind a chat. Use the ... on one of your messages to go back to before it.";

const TIP_SEEN_KEY = "conduit.chat.rewindTipSeen";

function tipSeen(): boolean {
  try {
    return window.localStorage.getItem(TIP_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** The one-time tip about rewinding, until the user closes it. */
export default function RewindTip() {
  const [seen, setSeen] = useState(tipSeen);
  if (seen) return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(TIP_SEEN_KEY, "1");
    } catch (err) {
      console.warn("[chat] could not remember the rewind tip", err);
    }
    setSeen(true);
  };
  return (
    <div data-cv-chat-rewind-tip="" className="flex items-start gap-2 rounded border border-card-border bg-well px-2 py-1.5 text-label text-ink-muted">
      <IconSlot icon="infoCircle" size={12} className="mt-0.5 shrink-0 text-ink-faint" />
      <span className="min-w-0 flex-1">{REWIND_TIP}</span>
      <IconButton icon="close" label="Close tip" size="sm" onClick={dismiss} />
    </div>
  );
}
