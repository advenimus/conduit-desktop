import type { ComponentPropsWithRef, ComponentPropsWithoutRef, ReactNode } from "react";
import { cx } from "../shared/cx";
import type { IconSource } from "../shared/IconSlot";
import { IconChip } from "../IconChip/IconChip";

export interface EmptyStateProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** Muted, 24px in a plain chip. The compact variant never shows one. */
  icon?: IconSource;
  /** No trailing period. */
  title: ReactNode;
  /** One line under the title. */
  description?: ReactNode;
  action?: ReactNode;
  /** One muted line and an optional action, left aligned: for panes and lists. */
  compact?: boolean;
  /** Compact only: no side inset, so the line lines up with the text of the rows or body around it. */
  flush?: boolean;
  /** Props for the title element, such as a data-cv-* or data-testid hook. */
  titleProps?: ComponentPropsWithoutRef<"p"> & { [hook: `data-${string}`]: string | undefined };
}

export function EmptyState({ icon, title, description, action, compact = false, flush = false, titleProps, className, ...rest }: EmptyStateProps) {
  if (compact) {
    return (
      <div className={cx("flex min-h-7 items-center gap-2 py-1", !flush && "px-2", className)} {...rest}>
        <p {...titleProps} className={cx("min-w-0 flex-1 text-body wrap-anywhere text-ink-muted", titleProps?.className)}>
          {title}
        </p>
        {action}
      </div>
    );
  }
  return (
    <div className={cx("flex flex-col items-center py-8 text-center", className)} {...rest}>
      {icon && <IconChip icon={icon} className="mb-3" />}
      <p {...titleProps} className={cx("text-heading font-semibold text-ink wrap-anywhere", titleProps?.className)}>
        {title}
      </p>
      {description && <p className="mt-1 max-w-sm text-body text-balance text-ink-muted wrap-anywhere">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
