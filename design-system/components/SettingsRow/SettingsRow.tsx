import { cloneElement, isValidElement, useId, type ComponentPropsWithRef, type ReactElement, type ReactNode } from "react";
import { cx } from "../shared/cx";

export interface SettingsRowProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  title: ReactNode;
  /** Right after the title, outside its <label>, so the label keeps its exact text (a plan badge). */
  badge?: ReactNode;
  description?: ReactNode;
  /**
   * A Switch on the right. The row then keeps the markup the live tests read: the title is a <label>
   * with its exact text and the switch a direct child of the [data-cv-toggle-row] line.
   */
  toggle?: ReactElement<{ id?: string }>;
  /** Any other control on the right: a Select, a SegmentedControl, buttons, a value with its unit. */
  control?: ReactNode;
  /** The id of the control the title names, which makes the title its <label>. Not for buttons: a label click would press them. */
  htmlFor?: string;
  /** Children take the full row width under the title (a slider) instead of the control column. */
  wide?: boolean;
  children?: ReactNode;
}

const TITLE = "text-body font-medium text-ink min-w-0 wrap-break-word";

// Beside a hint the control takes 208px (a Select) or 40% of the row, and what it holds wraps; the hint keeps the rest.
// It is never narrower than one thing in it, so nothing sticks out.
const CONTROL = "flex min-w-min shrink-0 flex-wrap items-center justify-end gap-2";

/** One setting: the title and one hint line on the left, its control on the right, and optional content under them. */
export function SettingsRow({ title, badge, description, toggle, control, htmlFor, wide = false, className, children, ...rest }: SettingsRowProps) {
  const generatedId = useId();
  const toggleId = (isValidElement(toggle) && toggle.props.id) || generatedId;
  const labelFor = toggle ? toggleId : htmlFor;
  return (
    <div className={cx("border-b border-hairline py-3 last:border-0", className)} {...rest}>
      <div data-cv-toggle-row={toggle ? "" : undefined} className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            {labelFor ? (
              <label htmlFor={labelFor} className={TITLE}>
                {title}
              </label>
            ) : (
              <div className={TITLE}>{title}</div>
            )}
            {badge}
          </div>
          {description && <div className="min-w-0 text-meta text-pretty wrap-break-word text-ink-muted">{description}</div>}
        </div>
        {toggle ? cloneElement(toggle, { id: toggleId }) : control != null && control !== false && <div className={cx(CONTROL, description ? "max-w-[max(13rem,40%)]" : "max-w-3/4")}>{control}</div>}
      </div>
      {children && <div className={cx("mt-2", !wide && "max-w-105")}>{children}</div>}
    </div>
  );
}
