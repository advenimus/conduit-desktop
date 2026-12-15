import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { IconSlot, type IconSource } from "./IconSlot";

export interface EmptyStateProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** 20px, muted. The compact variant never shows one. */
  icon?: IconSource;
  /** No trailing period. */
  title: ReactNode;
  /** One line under the title. */
  description?: ReactNode;
  action?: ReactNode;
  /** One muted line and an optional action, left aligned: for panes and lists. */
  compact?: boolean;
}

export function EmptyState({ icon, title, description, action, compact = false, className, ...rest }: EmptyStateProps) {
  if (compact) {
    return (
      <div className={cx("flex min-h-7 items-center gap-2 px-2 py-1", className)} {...rest}>
        <p className="min-w-0 flex-1 text-body text-ink-muted">{title}</p>
        {action}
      </div>
    );
  }
  return (
    <div className={cx("flex flex-col items-center gap-2 py-8 text-center", className)} {...rest}>
      {icon && <IconSlot icon={icon} size={20} className="text-ink-muted" />}
      <p className="text-body font-semibold text-ink-secondary">{title}</p>
      {description && <p className="-mt-1 text-meta text-ink-muted">{description}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
