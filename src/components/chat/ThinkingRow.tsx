import { cx } from "@conduit/design-system";
import TextBlock from "../ai/blocks/TextBlock";
import FoldArrow from "./FoldArrow";
import { FOLDED_BODY, FOLDED_HEAD } from "./foldedRow";
import type { AgentBlock } from "../../lib/chatEvents";

/** The agent's thinking where it happened: a folded row that opens to the text the provider shared; with no text, a plain muted line only while it is going on. */
export default function ThinkingRow({ block, live }: { block: Extract<AgentBlock, { kind: "thinking" }>; live: boolean }) {
  const state = live ? "live" : "done";
  if (!block.text) {
    if (!live) return null;
    return (
      <p data-cv-chat-thinking={state} className="py-1 pl-6 text-body text-ink-muted">
        Thinking
      </p>
    );
  }
  return (
    <details data-cv-chat-thinking={state} className="group text-body">
      <summary className={cx(FOLDED_HEAD, "w-fit items-center py-1 text-ink-muted hover:text-ink-secondary")}>
        <FoldArrow />
        Thinking
      </summary>
      <div data-cv-chat-thinking-text="" className={cx(FOLDED_BODY, "max-h-72")}>
        <TextBlock content={block.text} quiet />
      </div>
    </details>
  );
}
