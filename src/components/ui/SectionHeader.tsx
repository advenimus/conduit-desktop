import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { SECTION_LABEL_CLASS } from "./Text";

export interface SectionHeaderProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** Sentence case. */
  title: ReactNode;
  description?: ReactNode;
  /** Right-aligned controls on the title line. */
  actions?: ReactNode;
  /** Space under the header: md 8px, sm 4px, none for rows that bring their own. */
  spacing?: "none" | "sm" | "md";
}

const SPACING = { none: "", sm: "mb-1", md: "mb-2" } as const;

/** The one section label in the app. The title must stay an h3: the harness reads Sync tab section titles from h3 (B37). */
export function SectionHeader({ title, description, actions, spacing = "md", className, ...rest }: SectionHeaderProps) {
  return (
    <div className={cx(SPACING[spacing], className)} {...rest}>
      <div className="flex min-h-6 items-center gap-2">
        <h3 className={cx("min-w-0 flex-1", SECTION_LABEL_CLASS)}>{title}</h3>
        {actions}
      </div>
      {description && <p className="text-meta text-ink-muted">{description}</p>}
    </div>
  );
}
