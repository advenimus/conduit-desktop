import { cx } from "@conduit/design-system";
import FoldArrow from "./FoldArrow";
import { FOLDED_BODY, FOLDED_HEAD, RAW_TEXT } from "./foldedRow";

/** What the provider said, folded away: plain words come first, this is for anyone who wants the rest. */
export default function ErrorDetails({ detail }: { detail: string }) {
  return (
    <details data-cv-chat-error-details="" className="group text-meta text-ink-muted">
      <summary className={cx(FOLDED_HEAD, "w-fit items-center py-0.5 hover:text-ink-secondary")}>
        <FoldArrow />
        Details
      </summary>
      <pre className={cx(FOLDED_BODY, RAW_TEXT, "max-h-32 text-left")}>{detail}</pre>
    </details>
  );
}
