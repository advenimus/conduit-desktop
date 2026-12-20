import { createContext, useContext, type ComponentPropsWithRef, type ReactNode } from "react";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { IconSlot, type IconSource } from "./IconSlot";

export type DialogTone = "info" | "warn" | "danger";

export interface DialogContextValue {
  titleId: string;
  title: ReactNode;
  subtitle?: ReactNode;
  description?: ReactNode;
  icon?: IconSource;
  tone?: DialogTone;
  hideClose: boolean;
  /** Absent only for a dialog that cannot be dismissed, which also hides its close button. */
  onClose?: () => void;
}

export const DialogContext = createContext<DialogContextValue | null>(null);

// Only a warning or a danger dialog shows an icon: 16px, inline, in the tone color, with no tile behind it.
const TONE_ICON: Readonly<Record<Exclude<DialogTone, "info">, { glyph: IconSource; color: string }>> = {
  warn: { glyph: "alertTriangle", color: "text-warning" },
  danger: { glyph: "alertCircle", color: "text-danger" },
};

export interface DialogHeaderProps {
  /** Defaults to the Dialog's title, subtitle, description, icon and tone. */
  title?: ReactNode;
  /** Right after the title on its line (a vault name, a count). */
  subtitle?: ReactNode;
  /** A line under the title. */
  description?: ReactNode;
  /** Replaces the tone's glyph. Only warn and danger dialogs show an icon. */
  icon?: IconSource;
  tone?: DialogTone;
  hideClose?: boolean;
  /** Extra header content between the title and the close button. */
  children?: ReactNode;
  className?: string;
}

/** Title row: a warn or danger icon, the h2 (15/20, 600) the dialog is labelled by with its subtitle and description, and the Close button. */
export function DialogHeader({ title, subtitle, description, icon, tone, hideClose, children, className }: DialogHeaderProps) {
  const ctx = useContext(DialogContext);
  const shownTitle = title ?? ctx?.title;
  const shownSubtitle = subtitle ?? ctx?.subtitle;
  const shownDescription = description ?? ctx?.description;
  const shownTone = tone ?? ctx?.tone;
  const toneIcon = shownTone && shownTone !== "info" ? TONE_ICON[shownTone] : null;
  const noClose = hideClose ?? ctx?.hideClose ?? false;
  const oneLine = shownSubtitle == null && shownDescription == null;
  return (
    <div className={cx("flex items-center gap-2 px-4 pb-2 pt-4", className)}>
      {toneIcon && <IconSlot icon={icon ?? ctx?.icon ?? toneIcon.glyph} className={cx("shrink-0", !oneLine && "self-start mt-0.5", toneIcon.color)} />}
      {oneLine ? (
        <h2 id={ctx?.titleId} className="min-w-0 flex-1 text-heading font-semibold text-ink">
          {shownTitle}
        </h2>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 id={ctx?.titleId} className="min-w-0 text-heading font-semibold text-ink">
              {shownTitle}
            </h2>
            {shownSubtitle != null && (
              <span data-cv-dialog-subtitle="" className="flex min-w-0 items-center gap-2 text-meta text-ink-muted">
                {shownSubtitle}
              </span>
            )}
          </div>
          {shownDescription != null && (
            <p data-cv-dialog-description="" className="mt-0.5 text-meta text-ink-muted">
              {shownDescription}
            </p>
          )}
        </div>
      )}
      {children}
      {!noClose && ctx?.onClose && <IconButton icon="close" label="Close" onClick={ctx.onClose} className={oneLine ? "-mr-1" : "-mr-1 -mt-1 self-start"} />}
    </div>
  );
}

export function DialogBody({ className, children, ...rest }: ComponentPropsWithRef<"div">) {
  return (
    <div className={cx("min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-2 text-body text-ink-secondary", className)} {...rest}>
      {children}
    </div>
  );
}

/** Must stay the last child of the panel (or of the form): the harness reads `root > div:last-child button` (B3). */
export interface DialogFooterProps extends ComponentPropsWithRef<"div"> {
  /** Under a bordered body: pt-4 so the buttons clear the divider. */
  divided?: boolean;
}

export function DialogFooter({ divided = false, className, children, ...rest }: DialogFooterProps) {
  return (
    <div data-cv-dialog-footer="" className={cx("flex flex-wrap justify-end gap-2 px-4 pb-4", divided ? "pt-4" : "pt-2", className)} {...rest}>
      {children}
    </div>
  );
}
