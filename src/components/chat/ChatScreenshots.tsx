import { useState } from "react";
import { Button, IconSlot } from "../ui";
import type { AgentBlock, ChatImage } from "../../lib/chatEvents";

export const SCREENSHOTS_NOTICE =
  "Screenshots are kept encrypted on this computer for 30 days. They can show anything that was on screen, including secrets.";

const NOTICE_SEEN_KEY = "conduit.chat.screenshotsNoticeSeen";

const REMOVED_TEXT = { expired: "Screenshot removed after 30 days", gone: "Screenshot no longer kept" } as const;

function toolLabel(name: string): string {
  return name.replace(/^mcp__[^_]+__/, "");
}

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
    <div data-cv-chat-screenshots-notice="" className="flex items-start gap-2 rounded border border-card-border bg-well px-2 py-1.5 text-label text-ink-muted">
      <IconSlot icon="shieldLock" size={14} className="mt-0.5 shrink-0 text-ink-faint" />
      <span className="min-w-0 flex-1">{SCREENSHOTS_NOTICE}</span>
      <Button size="sm" variant="ghost" onClick={dismiss}>Got it</Button>
    </div>
  );
}

function Screenshot({ image, tool }: { image: ChatImage; tool: string }) {
  if (image.kind === "removed") {
    return (
      <div data-cv-chat-screenshot="removed" className="flex items-center gap-1.5 rounded border border-dashed border-card-border px-2 py-1.5 text-label text-ink-faint">
        <IconSlot icon="photo" size={12} />
        {REMOVED_TEXT[image.reason]}
      </div>
    );
  }
  return (
    <div data-cv-chat-screenshot="image" className="overflow-hidden rounded border border-card-border bg-well">
      <img src={`data:${image.mediaType};base64,${image.data}`} alt={`Screenshot from ${tool}`} className="block max-h-80 w-auto max-w-full" />
    </div>
  );
}

/** The pictures a tool call returned; `withNotice` marks the chat's first, which carries the one-time note. */
export default function ChatScreenshots({ block, withNotice }: { block: Extract<AgentBlock, { kind: "tool" }>; withNotice: boolean }) {
  if (!block.images || block.images.length === 0) return null;
  const tool = toolLabel(block.name);
  return (
    <div className="flex flex-col gap-1.5">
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
