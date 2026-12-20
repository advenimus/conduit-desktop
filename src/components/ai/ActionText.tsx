import { visibleText } from "../../../electron/services/visible-text";

/** What a tool call would do, whole: long text scrolls, and hidden characters show as escapes. */
export function ActionText({ summary, cut, className = "" }: { summary: string; cut?: boolean; className?: string }) {
  return (
    <>
      <div className={`max-h-48 overflow-y-auto ${className}`} tabIndex={0} aria-label="What it would do">
        <span className="whitespace-pre-wrap break-all font-mono allow-select">{visibleText(summary)}</span>
      </div>
      {cut && <p className="mt-1 text-meta text-ink-muted">This is long. Scroll to read all of it before you answer.</p>}
    </>
  );
}
