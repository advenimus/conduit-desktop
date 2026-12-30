import { createContext, useContext, useLayoutEffect, useRef, type ComponentPropsWithRef, type ReactNode, type RefObject } from "react";
import { watchSizes } from "../../hooks/watchSizes";
import { cx } from "../shared/cx";
import { IconButton } from "../IconButton/IconButton";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { useMergedRef } from "../shared/refs";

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
  /** The body is taller than its room: lines then stand around it, and header and footer keep the space of a divided one. */
  scrolls?: boolean;
  onScrolls?: (scrolls: boolean) => void;
}

/** The panel's own look; Dialog adds its size, its place and its motion. A name that is one long word breaks, and no text ends in one lonely word, in the title and in the body. */
export const DIALOG_PANEL = "on-overlay flex flex-col overflow-hidden rounded-dialog border border-overlay-line bg-overlay wrap-break-word text-pretty text-ink shadow-modal";

const TITLE = "text-dialog font-semibold text-ink";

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
  /** Over a line: the same space above and below, so the title and the Close button stand in the middle. */
  divided?: boolean;
  /** Extra header content between the title and the close button. */
  children?: ReactNode;
  className?: string;
}

/** Title row: a warn or danger icon, the h2 (15/20, 600) the dialog is labelled by with its subtitle and description, and the Close button. */
export function DialogHeader({ title, subtitle, description, icon, tone, hideClose, divided = false, children, className }: DialogHeaderProps) {
  const ctx = useContext(DialogContext);
  const shownTitle = title ?? ctx?.title;
  const shownSubtitle = subtitle ?? ctx?.subtitle;
  const shownDescription = description ?? ctx?.description;
  const shownTone = tone ?? ctx?.tone;
  const toneIcon = shownTone && shownTone !== "info" ? TONE_ICON[shownTone] : null;
  const noClose = hideClose ?? ctx?.hideClose ?? false;
  const oneLine = shownSubtitle == null && shownDescription == null;
  // The drawing and the Close button stay level with the title's first line, above a description as well as beside a
  // title that wraps. Without a description the words get the height of the Close button, which centers one line on it.
  const level = shownDescription == null ? { words: "py-1", glyph: "mt-1.5", close: "" } : { words: "", glyph: "mt-0.5", close: "-mt-1" };
  return (
    <div className={cx("flex min-h-13 shrink-0 items-center gap-2 px-4", divided || ctx?.scrolls ? "py-3" : "pb-2 pt-4", className)}>
      {toneIcon && <IconSlot icon={icon ?? ctx?.icon ?? toneIcon.glyph} className={cx("shrink-0 self-start", level.glyph, toneIcon.color)} />}
      {oneLine ? (
        <h2 id={ctx?.titleId} className={cx("min-w-0 flex-1", level.words, TITLE)}>
          {shownTitle}
        </h2>
      ) : (
        <div className={cx("min-w-0 flex-1", level.words)}>
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 id={ctx?.titleId} className={cx(shownSubtitle == null ? "min-w-0" : "max-w-4/5 shrink-0", TITLE)}>
              {shownTitle}
            </h2>
            {shownSubtitle != null && (
              <span data-cv-dialog-subtitle="" className="flex min-w-0 items-center gap-2 text-meta wrap-anywhere text-ink-muted">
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
      {!noClose && ctx?.onClose && <IconButton icon="close" label="Close" onClick={ctx.onClose} className={cx("-mr-1 self-start", level.close)} />}
    </div>
  );
}

export interface DialogBodyProps extends ComponentPropsWithRef<"div"> {
  /** Between lines the screen draws itself: py-4 so the content clears them. Without it, the body draws its own lines while it scrolls. */
  divided?: boolean;
}

// The scrollbar has its place in the right padding at all times, so the content ends 16px from the edge with and without one.
const BODY_SIDES = "pl-4 pr-[calc(1rem-var(--scrollbar-width,0px))] [scrollbar-gutter:stable]";

// Without a footer the panel's own edge is the lower line.
const BODY_SCROLLS = "border-y border-hairline py-4 last:border-b-0";

function useReportScrolls(ref: RefObject<HTMLElement | null>, report: ((scrolls: boolean) => void) | undefined): void {
  useLayoutEffect(() => {
    const body = ref.current;
    if (!body || !report) return;
    // One pixel of play: at a zoom of 110% the two heights can be rounded apart.
    const measure = () => report(body.scrollHeight > body.clientHeight + 1);
    measure();
    const unwatch = watchSizes(body, measure);
    return () => {
      unwatch();
      report(false);
    };
  }, [ref, report]);
}

export function DialogBody({ divided = false, className, children, ref, ...rest }: DialogBodyProps) {
  const ctx = useContext(DialogContext);
  const bodyRef = useRef<HTMLDivElement>(null);
  const setBodyRef = useMergedRef(bodyRef, ref);
  useReportScrolls(bodyRef, divided ? undefined : ctx?.onScrolls);
  const edges = divided ? "py-4" : ctx?.scrolls ? BODY_SCROLLS : "py-2";
  return (
    <div ref={setBodyRef} className={cx("min-h-0 flex-1 space-y-3 overflow-y-auto text-body text-ink-secondary", BODY_SIDES, edges, className)} {...rest}>
      {children}
    </div>
  );
}

/** Must stay the last child of the panel (or of the form): the harness reads `root > div:last-child button`. */
export interface DialogFooterProps extends ComponentPropsWithRef<"div"> {
  /** Under a bordered body: pt-4 so the buttons clear the divider. */
  divided?: boolean;
}

export function DialogFooter({ divided = false, className, children, ...rest }: DialogFooterProps) {
  const ctx = useContext(DialogContext);
  return (
    <div data-cv-dialog-footer="" className={cx("flex flex-wrap justify-end gap-2 px-4 pb-4", divided || ctx?.scrolls ? "pt-4" : "pt-2", className)} {...rest}>
      {children}
    </div>
  );
}
