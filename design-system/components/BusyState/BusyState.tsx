import type { ComponentPropsWithRef, ReactNode } from "react";
import { Spinner } from "../Spinner/Spinner";
import { cx } from "../shared/cx";

export interface BusyStateProps extends Omit<ComponentPropsWithRef<"div">, "children"> {
  /** What is happening, ending in three dots: "Importing entries...". */
  text: ReactNode;
  /** One quiet line: what the person can do meanwhile, or why it takes long. */
  description?: ReactNode;
  /** Under the words: a button that stops it, a code to type somewhere else. */
  action?: ReactNode;
}

/** A pane or a dialog while it works and has nothing else to show. It stands where an EmptyState would. */
export function BusyState({ text, description, action, className, ...rest }: BusyStateProps) {
  return (
    <div className={cx("flex flex-col items-center py-8 text-center", className)} {...rest}>
      <Spinner size={24} className="mb-3 text-ink-muted" />
      <p className="text-body text-ink-secondary wrap-anywhere">{text}</p>
      {description && <p className="mt-1 max-w-sm text-meta text-balance text-ink-muted wrap-anywhere">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
