import { Fragment, useLayoutEffect, useRef, type ComponentType, type ReactNode } from "react";
import { cx } from "../components/shared/cx";

/** The groups of the list on the left, in their order there. */
export const SHOW_GROUPS = [
  "Foundations",
  "Actions",
  "Fields",
  "Choices",
  "Navigation",
  "Lists",
  "Overlays",
  "Status",
  "Content",
  "Patterns",
] as const;
export type ShowGroup = (typeof SHOW_GROUPS)[number];

export type Surface = "canvas" | "tray" | "sheet" | "overlay" | "well";

export interface Example {
  /** What the example shows, in a few words. */
  title: string;
  /** One line that says what to look at, or when this form is the right one. */
  note?: string;
  /** The surface it lies on: the sheet unless told otherwise. With several, the example is drawn once on each. */
  on?: Surface | readonly Surface[];
  /** For a part that brings a card or tray of its own: no card around the example. */
  bare?: boolean;
  /** A component, so an example can hold state. */
  render: ComponentType;
}

/** What `<Name>.show.tsx` exports by default. The catalogue finds the file by its name, so there is no list to edit. */
export interface Show {
  group: ShowGroup;
  /** One sentence under the part's name. */
  summary: string;
  examples: readonly Example[];
}

export type ForcedState = "hover" | "active" | "focus";

/** A part's props with a forced state among them, for a table of states. */
export type StateProps<P> = Partial<P> & { "data-force"?: string };

/** Spread on a part to draw it as if the pointer or the keyboard were on it. */
export function forced(...states: ForcedState[]): { "data-force": string } {
  return { "data-force": states.join(" ") };
}

/** The same for an element inside a part: the first one that matches `on`. */
export function Force({ states, on, children }: { states: readonly ForcedState[]; on: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const value = states.join(" ");
  useLayoutEffect(() => {
    ref.current?.querySelector(on)?.setAttribute("data-force", value);
  });
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

/** `cx` does not merge classes, so a default steps aside when className brings its own. */
function unlessGiven(className: string | undefined, prefix: string, fallback: string): string | false {
  return !className?.split(" ").some((name) => name.startsWith(prefix)) && fallback;
}

/** Parts side by side, wrapping. 12px apart and centered, unless className says otherwise. */
export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex flex-wrap", unlessGiven(className, "items-", "items-center"), unlessGiven(className, "gap-", "gap-3"), className)}>{children}</div>;
}

/** Parts under each other, as wide as the reading column at most. 12px apart, unless className says otherwise. */
export function Column({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex w-full flex-col", unlessGiven(className, "max-w-", "max-w-content"), unlessGiven(className, "gap-", "gap-3"), className)}>{children}</div>;
}

/** One sample with its caption above it. */
export function Labeled({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-2", className)}>
      <span className="text-meta text-ink-muted">{label}</span>
      {children}
    </div>
  );
}

interface MatrixProps<R extends string, C extends string> {
  rows: readonly R[];
  columns: readonly C[];
  /** The words beside a row, when its name is not enough. */
  rowLabel?: (row: R) => string;
  /** Null leaves a cell empty. */
  children: (row: R, column: C) => ReactNode;
}

/** Every kind of a part against every state. */
export function Matrix<R extends string, C extends string>({ rows, columns, rowLabel = (row) => row, children }: MatrixProps<R, C>) {
  return (
    <div
      className="grid w-max max-w-full items-center justify-items-start gap-x-5 gap-y-3"
      style={{ gridTemplateColumns: `minmax(6rem, max-content) repeat(${columns.length}, max-content)` }}
    >
      <span />
      {columns.map((column) => (
        <span key={column} className="text-meta text-ink-muted">
          {column}
        </span>
      ))}
      {rows.map((row) => (
        <Fragment key={row}>
          <span className="pr-2 text-meta text-ink-muted">{rowLabel(row)}</span>
          {columns.map((column) => (
            <div key={column} className="flex items-center">
              {children(row, column)}
            </div>
          ))}
        </Fragment>
      ))}
    </div>
  );
}
