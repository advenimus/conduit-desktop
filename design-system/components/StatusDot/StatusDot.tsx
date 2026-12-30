import type { ComponentPropsWithRef, ReactNode } from "react";
import { CircleFilledIcon, CircleXIcon } from "../../icons";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { Spinner } from "../Spinner/Spinner";

export type StatusDotState = "connected" | "connecting" | "disconnected" | "idle";

export interface StatusDotProps extends Omit<ComponentPropsWithRef<"span">, "children"> {
  state: StatusDotState;
}

// Drawn around the dot without taking room, so words beside it stand where they do for every other state.
const SOFT_RING = "relative before:absolute before:-inset-px before:rounded-full before:bg-current before:opacity-20";

// A contrast theme paints all of them one color, so there the shape says which: open has a line around the dot, and one
// being made is a hollow circle. The ring's fill would only dim the dot under it.
const RINGED_IN_FORCED_COLORS = "forced-colors:before:border forced-colors:before:border-[CanvasText] forced-colors:before:bg-transparent forced-colors:before:opacity-100";
const HOLLOW_IN_FORCED_COLORS =
  "forced-colors:relative forced-colors:[&>svg]:invisible forced-colors:before:absolute forced-colors:before:inset-0.5 forced-colors:before:rounded-full forced-colors:before:border-2 forced-colors:before:border-[CanvasText]";

// Only a connection that is being made right now moves, and only an open one has the ring.
const DOT: Readonly<Record<StatusDotState, string>> = {
  connected: cx("text-(--c-state-connected)", SOFT_RING, RINGED_IN_FORCED_COLORS),
  connecting: cx("text-(--c-state-connecting) animate-pulse motion-reduce:animate-none", HOLLOW_IN_FORCED_COLORS),
  disconnected: "text-(--c-state-error)",
  idle: "text-ink-muted",
};

/** The 8px connection state dot, with a soft ring while connected; a dropped connection is a circle with an x, as beside the word "Failed". */
export function StatusDot({ state, className, ...rest }: StatusDotProps) {
  return (
    <span data-cv-state={state} className={cx("flex size-3 shrink-0", DOT[state], className)} {...rest}>
      {state === "disconnected" ? <CircleXIcon size={12} /> : <CircleFilledIcon size={12} />}
    </span>
  );
}

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface StatusTextProps extends ComponentPropsWithRef<"span"> {
  tone?: StatusTone;
  /** A connection state, drawn as the StatusDot. */
  dot?: StatusDotState;
  /** A 16px icon instead of a dot. */
  icon?: IconSource;
  /** A turning 16px loader instead of a dot or icon, for a state that is live right now. */
  spinner?: boolean;
  children: ReactNode;
}

const TEXT: Readonly<Record<StatusTone, string>> = {
  neutral: "text-ink-muted",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

/** The one way to show a state in a row: a dot, a 16px icon or a live spinner, then one word. */
export function StatusText({ tone = "neutral", dot, icon, spinner = false, className, children, ...rest }: StatusTextProps) {
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-meta", TEXT[tone], className)} {...rest}>
      {spinner ? (
        <Spinner className="shrink-0" />
      ) : dot ? (
        <StatusDot state={dot} />
      ) : icon ? (
        <IconSlot icon={icon} className="shrink-0" />
      ) : null}
      {children}
    </span>
  );
}
