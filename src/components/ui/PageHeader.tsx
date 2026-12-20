import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";

export interface PageHeaderProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  title: ReactNode;
  /** One muted line under the title: counts, a place, a time. */
  meta?: ReactNode;
  /** Buttons on the right, level with the title. */
  actions?: ReactNode;
}

/** A page's title (20/28, 600), one meta line and its actions. */
export function PageHeader({ title, meta, actions, className, ...rest }: PageHeaderProps) {
  return (
    <div className={cx("flex items-start gap-4", className)} {...rest}>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-title font-semibold text-ink">{title}</h1>
        {meta != null && <p className="text-meta text-ink-muted">{meta}</p>}
      </div>
      {actions != null && <div className="flex shrink-0 items-center gap-2 pt-0.5">{actions}</div>}
    </div>
  );
}
