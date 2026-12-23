import { IconSlot } from "../ui";
import TextBlock from "../ai/blocks/TextBlock";
import type { AgentBlock } from "../../lib/chatEvents";

/** The agent's thinking where it happened: a folded row that opens to the text the provider shared; with no text, a plain muted line only while it is going on. */
export default function ThinkingRow({ block, live }: { block: Extract<AgentBlock, { kind: "thinking" }>; live: boolean }) {
  const state = live ? "live" : "done";
  if (!block.text) {
    if (!live) return null;
    return (
      <p data-cv-chat-thinking={state} className="flex min-h-7 items-center pl-6 text-body text-ink-muted">
        Thinking
      </p>
    );
  }
  return (
    <details data-cv-chat-thinking={state} className="group text-body">
      <summary className="flex min-h-7 w-fit cursor-pointer list-none items-center gap-2 rounded-md px-1 text-ink-muted transition-[color,background-color] duration-100 hover:bg-hover hover:text-ink-secondary">
        <IconSlot icon="chevronRight" size={12} className="transition-transform duration-100 group-open:rotate-90" />
        Thinking
      </summary>
      <div data-cv-chat-thinking-text="" className="mt-1 ml-6 max-h-72 overflow-auto rounded-md bg-well p-3">
        <TextBlock content={block.text} quiet />
      </div>
    </details>
  );
}
