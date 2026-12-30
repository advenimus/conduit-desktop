import { cx } from "@conduit/design-system";
import { lineDiff } from "./lineDiff";

const STYLE = {
  same: "text-ink-muted",
  added: "bg-success-bg text-ink",
  removed: "bg-danger-bg text-ink",
} as const;

const MARK = { same: " ", added: "+", removed: "\u2212" } as const;

const MARK_STYLE = { same: "text-ink-muted", added: "text-success", removed: "text-danger" } as const;

export default function DiffView({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after);
  if (lines.every((l) => l.kind === "same")) return <p className="text-body text-ink-muted">No changes in the text</p>;
  return (
    <pre className="max-h-[50vh] overflow-auto rounded-lg border border-sheet-line bg-sheet py-2 font-mono text-meta allow-select">
      {lines.map((l, i) => (
        <div key={i} className={cx("flex px-3", STYLE[l.kind])}>
          <span className={cx("w-4 shrink-0 select-none", MARK_STYLE[l.kind])}>{MARK[l.kind]}</span>
          <span className="min-w-0 flex-1 wrap-break-word whitespace-pre-wrap">{l.text || " "}</span>
        </div>
      ))}
    </pre>
  );
}
