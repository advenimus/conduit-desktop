import { useId, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "../../icons";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { SHEET, SHEET_WAITING, TRAY, TRAY_WAITING } from "../shared/surfaces";

/** "waiting" is the amber tray of something that needs the person. */
export type TrayTone = "neutral" | "waiting";

export interface TrayProps extends ComponentPropsWithRef<"div"> {
  tone?: TrayTone;
  /**
   * The tray lies under the box that comes next instead of holding a sheet: its lower end runs behind that box, so the
   * lines at its sides end there and its own round corners do not show. The next box is `relative`, filled, at least
   * 40px high and as wide as the tray.
   */
  tucked?: boolean;
}

// The bottom corners take the sheet's radius, so where the sheet covers them the two lines are one.
const trayClasses = (tone: TrayTone, className?: string) =>
  cx("min-w-0", tone === "waiting" ? TRAY_WAITING : TRAY, "has-[>[data-tray-sheet]]:rounded-b-lg", className);

/** The quiet lower layer on its own, for a head that TrayHead cannot draw. A TraySheet goes last in it. */
export function Tray({ tone = "neutral", tucked = false, className, ...rest }: TrayProps) {
  return <div className={trayClasses(tone, cx(tucked && "-mb-6.25 pb-6", className))} {...rest} />;
}

/** The space inside the sheet: "rows" for ListRow and TreeRow, "text" for words and fields, "none" for content with its own. */
export type SheetInset = "rows" | "text" | "none";

export interface TraySheetProps extends ComponentPropsWithRef<"div"> {
  tone?: TrayTone;
  inset?: SheetInset;
}

// With either space, what a row or a paragraph starts with stands exactly under the title.
const INSET: Readonly<Record<SheetInset, string>> = { rows: "p-1", text: "p-3", none: "overflow-clip" };

/** The crisp upper layer. Its line lies on the tray's own. */
export function TraySheet({ tone = "neutral", inset = "rows", className, ...rest }: TraySheetProps) {
  return (
    <div
      data-tray-sheet=""
      className={cx("-mx-px -mb-px rounded-lg [--row-surface:var(--c-sheet)]", tone === "waiting" ? SHEET_WAITING : SHEET, INSET[inset], className)}
      {...rest}
    />
  );
}

export interface TrayHeadProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** Sentence case. */
  title: ReactNode;
  titleId?: string;
  /** A quiet second line. The title then reads as a name: "Acme Infrastructure" over "19 entries, 2 open". */
  description?: ReactNode;
  /**
   * The words say what to do or what comes next, so they are read whole: the second line wraps, and the `meta` takes a
   * line of its own when there is no room beside the title.
   */
  wrap?: boolean;
  /** A 16px drawing before the title. */
  leading?: ReactNode;
  /** Quiet words on the right: a count, a time, "Waiting for your OK". */
  meta?: ReactNode;
  /** Small controls on the right: IconButton or Button, both size="sm". */
  actions?: ReactNode;
  tone?: TrayTone;
  /** Makes the title a button that opens and closes what lies under it. */
  toggle?: { open: boolean; onToggle: () => void; controls?: string };
}

function titleLook(tone: TrayTone, named: boolean): string {
  if (tone === "waiting") return "text-heading font-semibold text-ink";
  return named ? "text-body font-semibold text-ink" : "text-body font-medium text-ink-secondary";
}

/** The tray's title line: 36px, or 52px with a second line. */
export function TrayHead({ title, titleId, description, wrap = false, leading, meta, actions, tone = "neutral", toggle, className, ...rest }: TrayHeadProps) {
  const named = Boolean(description);
  const waiting = tone === "waiting";
  const Chevron = toggle?.open ? ChevronDownIcon : ChevronRightIcon;
  // A question may be long and must be read whole; a name ends in dots.
  const fit = waiting ? "wrap-anywhere" : "truncate";
  const words = (
    <>
      {toggle && (
        <span className="flex h-5 w-3 shrink-0 items-center justify-center text-ink-muted">
          <Chevron size={12} />
        </span>
      )}
      {leading && <span className="flex h-5 shrink-0 items-center">{leading}</span>}
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={titleId} className={cx(fit, titleLook(tone, named))}>
          {title}
        </span>
        {description && <span className={cx("text-meta font-normal text-ink-muted tabular-nums", wrap ? "wrap-anywhere" : "truncate")}>{description}</span>}
      </span>
    </>
  );
  return (
    <div className={cx("flex items-center gap-x-2", (waiting || wrap) && "flex-wrap gap-y-1", toggle ? "p-1" : "py-2 pl-3", actions ? "pr-1.5" : "pr-3", className)} {...rest}>
      <h3 className={cx("min-w-0", waiting || wrap ? "flex-auto" : "flex-1")}>
        {toggle ? (
          <button
            type="button"
            aria-expanded={toggle.open}
            aria-controls={toggle.open ? toggle.controls : undefined}
            onClick={toggle.onToggle}
            className={cx("flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left focus-ring hover:bg-hover active:bg-selected", COLOR_TRANSITION)}
          >
            {words}
          </button>
        ) : (
          <span className="flex min-w-0 items-start gap-2">{words}</span>
        )}
      </h3>
      {/* Where a head wraps and has no room for it, the meta goes under the title's first word. */}
      {meta && <span className={cx("flex items-center gap-2 self-start text-meta text-ink-muted tabular-nums", wrap ? "min-h-5" : "h-5 shrink-0", toggle && "mt-1 pr-1", (waiting || wrap) && Boolean(leading) && "pl-6")}>{meta}</span>}
      {/* Controls are taller than the title's line and must not make the tray taller. */}
      {actions && <div className="-my-1 flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}

export interface TrayCardProps extends Omit<ComponentPropsWithRef<"section">, "title">, Pick<TrayHeadProps, "title" | "description" | "leading" | "meta" | "actions"> {
  tone?: TrayTone;
  inset?: SheetInset;
  /** The title opens and closes the sheet. */
  collapsible?: boolean;
  /** Controlled open state; leave undefined to let the card keep its own. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** What lies on the sheet. Without it the card is only the tray, such as a locked vault. */
  children?: ReactNode;
}

/** A quiet gray tray that holds a title, with a crisp sheet on top that holds the content. */
export function TrayCard({
  title,
  description,
  leading,
  meta,
  actions,
  tone = "neutral",
  inset = "rows",
  collapsible = false,
  open,
  defaultOpen = true,
  onOpenChange,
  className,
  children,
  ...rest
}: TrayCardProps) {
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const id = useId();
  const titleId = `${id}-title`;
  const sheetId = `${id}-sheet`;
  const filled = children !== undefined && children !== null && children !== false;
  const shown = !collapsible || (open ?? ownOpen);
  const onToggle = () => {
    if (open === undefined) setOwnOpen(!shown);
    onOpenChange?.(!shown);
  };
  return (
    <section aria-labelledby={titleId} className={trayClasses(tone, className)} {...rest}>
      <TrayHead
        title={title}
        titleId={titleId}
        description={description}
        leading={leading}
        meta={meta}
        actions={actions}
        tone={tone}
        toggle={collapsible && filled ? { open: shown, onToggle, controls: sheetId } : undefined}
      />
      {filled && shown && (
        <TraySheet id={sheetId} tone={tone} inset={inset}>
          {children}
        </TraySheet>
      )}
    </section>
  );
}
