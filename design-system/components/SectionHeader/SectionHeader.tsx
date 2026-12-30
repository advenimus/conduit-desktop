import type { ComponentPropsWithRef, ComponentPropsWithoutRef, ReactNode } from "react";
import { cx } from "../shared/cx";
import { SECTION_LABEL_CLASS } from "../Text/Text";

export interface SectionHeaderProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** Sentence case. */
  title: ReactNode;
  /** The id of the title, for a section that takes its name from it. */
  titleId?: string;
  description?: ReactNode;
  /** How many things stand under it, quiet at the right of the title line. */
  count?: number;
  /** Props for the count, such as a data-cv-* hook. */
  countProps?: Omit<ComponentPropsWithoutRef<"span">, "children"> & { [hook: `data-${string}`]: string | undefined };
  /** Right-aligned controls on the title line. */
  actions?: ReactNode;
  /** Space under the header: md 8px, sm 4px, none for rows that bring their own. On a tray it is always the tray's. */
  spacing?: "none" | "sm" | "md";
  /**
   * "rows" stands over ListRows and starts and ends where they do, 8px in. "tray" is the head of a tray card: it looks
   * like TrayHead, and its description is a sentence that wraps.
   */
  on?: "page" | "rows" | "tray";
}

const SPACING = { none: "", sm: "mb-1", md: "mb-2" } as const;

/** The one section label in the app. The title must stay an h3: the harness reads Sync tab section titles from h3. */
export function SectionHeader({ title, titleId, description, count, countProps, actions: controls, spacing = "md", on = "page", className, ...rest }: SectionHeaderProps) {
  const number = count !== undefined && (
    <span {...countProps} className={cx("text-meta text-ink-muted tabular-nums", countProps?.className)}>
      {count}
    </span>
  );
  const actions = (number || controls) && (
    <>
      {number}
      {controls}
    </>
  );
  if (on === "tray") {
    return (
      <div className={cx("flex items-start gap-3 py-2 pl-3", actions ? "pr-1.5" : "pr-3", className)} {...rest}>
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-body font-medium text-ink-secondary">
            {title}
          </h3>
          {description && <p className="mt-0.5 text-meta text-pretty text-ink-muted">{description}</p>}
        </div>
        {/* As high as the title's line: a small button is taller, and must not make the tray's head larger. */}
        {actions && <div className="flex h-5 shrink-0 items-center gap-1">{actions}</div>}
      </div>
    );
  }
  return (
    <div className={cx(SPACING[spacing], on === "rows" && "px-2", className)} {...rest}>
      <div className="flex min-h-6 items-center gap-2">
        <h3 id={titleId} className={cx("min-w-0 flex-1", SECTION_LABEL_CLASS)}>
          {title}
        </h3>
        {actions}
      </div>
      {description && <p className="text-meta text-ink-muted">{description}</p>}
    </div>
  );
}
