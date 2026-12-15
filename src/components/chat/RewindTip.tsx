import { useState } from "react";
import { IconButton, IconSlot, InlineNote } from "../ui";

/** The tip's words; on screen the More button's glyph sits before "More". */
export const REWIND_TIP = "To go back, use More on one of your messages and choose Rewind to here";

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
    <InlineNote data-cv-chat-rewind-tip="" icon="infoCircle" action={<IconButton icon="close" label="Close tip" size="sm" onClick={dismiss} />}>
      To go back, use <IconSlot icon="ellipsis" className="inline align-text-bottom" /> More on one of your messages and choose Rewind to here
    </InlineNote>
  );
}
