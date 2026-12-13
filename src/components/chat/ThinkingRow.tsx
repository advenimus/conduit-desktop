import { IconSlot, cx } from "../ui";
import TextBlock from "../ai/blocks/TextBlock";
import type { AgentBlock } from "../../lib/chatEvents";

/** The agent's thinking where it happened: a label, which opens to the text when the provider shared it. */
export default function ThinkingRow({ block, live }: { block: Extract<AgentBlock, { kind: "thinking" }>; live: boolean }) {
  const label = (
    <>
      <IconSlot icon="sparkles" size={12} className={cx("text-ink-faint", live && "animate-pulse")} />
      <span className={cx("italic", live && "animate-pulse")}>Thinking</span>
    </>
  );
  const state = live ? "live" : "done";
  if (!block.text) {
    return (
      <p data-cv-chat-thinking={state} className="flex items-center gap-1.5 pl-[18px] text-label text-ink-faint">
        {label}
      </p>
    );
  }
  return (
    <details data-cv-chat-thinking={state} className="group text-label">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-ink-faint hover:text-ink-secondary">
        <IconSlot icon="chevronRight" size={12} className="transition-transform group-open:rotate-90" />
        {label}
      </summary>
      <div data-cv-chat-thinking-text="" className="mt-1 ml-[5px] max-h-72 overflow-auto border-l border-card-border pl-3">
        <TextBlock content={block.text} className="text-label text-ink-muted prose-strong:text-ink-secondary" />
      </div>
    </details>
  );
}
