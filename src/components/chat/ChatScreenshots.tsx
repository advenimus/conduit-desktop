import { useState } from "react";
import { Button, InlineNote } from "@conduit/design-system";
import { toolDisplayName } from "../../lib/toolName";
import type { AgentBlock, ChatImage } from "../../lib/chatEvents";

export const SCREENSHOTS_NOTICE =
  "Screenshots are kept encrypted on this computer for 30 days. They can show anything that was on screen, including secrets.";

const NOTICE_SEEN_KEY = "conduit.chat.screenshotsNoticeSeen";

const REMOVED_TEXT = { expired: "Screenshot removed after 30 days", gone: "Screenshot no longer kept" } as const;

function noticeSeen(): boolean {
  try {
    return window.localStorage.getItem(NOTICE_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** The one-time note on what saved screenshots can hold, until the user dismisses it. */
function ScreenshotsNotice() {
  const [seen, setSeen] = useState(noticeSeen);
  if (seen) return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(NOTICE_SEEN_KEY, "1");
    } catch (err) {
      console.warn("[chat] could not remember the screenshots note", err);
    }
    setSeen(true);
  };
  return (
    <InlineNote
      data-cv-chat-screenshots-notice=""
      icon="shield"
      action={
        <Button size="sm" variant="ghost" className="-mr-2" onClick={dismiss}>
          Got it
        </Button>
      }
    >
      {SCREENSHOTS_NOTICE}
    </InlineNote>
  );
}

function Screenshot({ image, tool }: { image: ChatImage; tool: string }) {
  if (image.kind === "removed") {
    return (
      <InlineNote data-cv-chat-screenshot="removed" icon="photo">
        {REMOVED_TEXT[image.reason]}
      </InlineNote>
    );
  }
  return (
    <div data-cv-chat-screenshot="image" className="my-1 w-fit max-w-full overflow-hidden rounded-lg border border-sheet-line">
      <img src={`data:${image.mediaType};base64,${image.data}`} alt={`Screenshot from ${tool}`} className="block max-h-80 w-auto max-w-full" />
    </div>
  );
}

/** The pictures a tool call returned; `withNotice` marks the chat's first, which carries the one-time note. */
export default function ChatScreenshots({ block, withNotice }: { block: Extract<AgentBlock, { kind: "tool" }>; withNotice: boolean }) {
  if (!block.images || block.images.length === 0) return null;
  const tool = toolDisplayName(block.name);
  return (
    <div data-chat-pictures="" className="flex flex-col gap-1 pl-6">
      {block.images.map((image, i) => <Screenshot key={i} image={image} tool={tool} />)}
      {withNotice && <ScreenshotsNotice />}
    </div>
  );
}

/** The id of the first tool call in the chat that returned a picture still kept, or null. */
export function firstScreenshotTool(blocks: readonly AgentBlock[]): string | null {
  const first = blocks.find((b) => b.kind === "tool" && b.images?.some((image) => image.kind === "image"));
  return first?.kind === "tool" ? first.id : null;
}
