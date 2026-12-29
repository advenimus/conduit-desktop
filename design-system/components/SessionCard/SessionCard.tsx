import type { ComponentPropsWithRef, ReactNode } from "react";
import { CARD_COVER } from "../shared/cover";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { DISABLED, SHEET, TRAY } from "../shared/surfaces";
import { StatusDot } from "../StatusDot/StatusDot";

interface SessionCardBase extends Omit<ComponentPropsWithRef<"button">, "name" | "children"> {
  name: ReactNode;
  /** One line: who is using the session. */
  description?: ReactNode;
  /** The entry's EntryChip. */
  chip: ReactNode;
  /** Right of the words. A green dot unless told otherwise; null for a session that is closed. */
  status?: ReactNode;
  /** The live picture, drawn by the screen. It fills a box 132px high, is only looked at, and is not read out. A panel without one is only its words. */
  children?: ReactNode;
}

/** For a grid: one button, with its words under the picture. */
interface SessionTileProps extends SessionCardBase {
  layout?: "tile";
  /** One or two IconButton size="sm". They show under the pointer and for the keyboard, beside the status and over the end of the words, and move nothing. */
  actions?: ReactNode;
}

/** For the middle of a text, such as a chat: the words stand over the picture, and the picture alone is the button, named by `aria-label`. */
interface SessionPanelProps extends SessionCardBase {
  layout: "panel";
  /** A Button size="sm" beside the words, always in sight, such as "Take over". */
  control?: ReactNode;
}

export type SessionCardProps = SessionTileProps | SessionPanelProps;

// On the words' part of the card, left of the status, which stays in sight.
const ACTIONS = cx(CARD_COVER, "top-34 right-7 bottom-1.25 bg-tray pr-1 group-hover/session:opacity-100 group-focus-within/session:opacity-100");

const PICTURE = cx("pointer-events-none relative block h-33 overflow-clip rounded-lg", SHEET, COLOR_TRANSITION);

function Words({ name, description }: Pick<SessionCardProps, "name" | "description">) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-body font-medium text-ink">{name}</span>
      {description && <span className="truncate text-meta text-ink-muted">{description}</span>}
    </span>
  );
}

const CONNECTED = <StatusDot state="connected" title="Connected" />;

function SessionPanel({ layout: _layout, name, description, chip, status = CONNECTED, control, className, children, type = "button", ...rest }: SessionPanelProps) {
  const pictured = Boolean(children);
  return (
    // The bottom corners take the picture's radius, so the two lines are one there.
    <div className={cx("flex min-w-0 flex-col", TRAY, pictured && "rounded-b-lg", className)}>
      <div className="flex min-h-13 items-center gap-2.5 px-2.5 py-2">
        {chip}
        <Words name={name} description={description} />
        {status}
        {control && <span className="flex shrink-0 items-center gap-1">{control}</span>}
      </div>
      {pictured && (
        <button type={type} className={cx("group/picture -mx-px -mb-px rounded-lg text-left focus-ring-outside", DISABLED)} {...rest}>
          <span aria-hidden="true" inert className={cx(PICTURE, "group-hover/picture:border-line-strong")}>
            {children}
          </span>
        </button>
      )}
    </div>
  );
}

function SessionTile({
  layout: _layout,
  name,
  description,
  chip,
  status = CONNECTED,
  actions,
  className,
  children,
  type = "button",
  ...rest
}: SessionTileProps) {
  return (
    <div className={cx("group/session relative flex min-w-0", className)}>
      <button
        type={type}
        // The top corners take the picture's radius, so the two lines are one there.
        className={cx(
          "flex w-full min-w-0 flex-col rounded-t-lg text-left select-none focus-ring-outside group-hover/session:border-line-strong active:bg-selected",
          TRAY,
          COLOR_TRANSITION,
          DISABLED,
        )}
        {...rest}
      >
        <span
          aria-hidden="true"
          inert
          className={cx(PICTURE, "-mx-px -mt-px self-stretch group-hover/session:border-line-strong")}
        >
          {children}
        </span>
        <span className="flex w-full min-w-0 items-center gap-2.5 py-2.5 pr-3 pl-2.5">
          {chip}
          <Words name={name} description={description} />
          {status}
        </span>
      </button>
      {actions && <span className={ACTIONS}>{actions}</span>}
    </div>
  );
}

/** An open session: what it shows right now, its name, and who is using it. */
export function SessionCard(props: SessionCardProps) {
  return props.layout === "panel" ? <SessionPanel {...props} /> : <SessionTile {...props} />;
}
