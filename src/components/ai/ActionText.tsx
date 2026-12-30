import { visibleText } from "../../../electron/services/visible-text";

export const ACTION_TEXT_LABEL = "What it would do";
export const ACTION_TEXT_CUT = "This is long. Scroll to read all of it before you answer.";

/** Text an agent wrote or chose as a question may show it: hidden characters come out as escapes. */
export const actionText = visibleText;

/** What a tool call would do, whole, in a box of its own: long text scrolls. */
export function ActionText({ summary, cut }: { summary: string; cut?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label={ACTION_TEXT_LABEL} tabIndex={0} className="max-h-48 overflow-y-auto rounded-md bg-well px-3 py-2 focus-ring">
        <pre className="allow-select font-mono text-meta whitespace-pre-wrap wrap-anywhere text-ink">{actionText(summary)}</pre>
      </div>
      {cut && <p className="text-meta text-ink-muted">{ACTION_TEXT_CUT}</p>}
    </div>
  );
}
