import { createContext, useContext, type ComponentPropsWithRef, type ReactNode } from "react";
import { cx } from "../shared/cx";
import { isNumeric } from "../shared/numeric";

/** "beside": a column of labels, then the values. "above": each label over its value, for a narrow column. */
export type FactListLayout = "beside" | "above";

/** "body" where the facts are what a person came to read, "meta" where they support something bigger, such as a command in a question. */
export type FactListSize = "body" | "meta";

const FactLayout = createContext<FactListLayout>("beside");

export interface FactListProps extends ComponentPropsWithRef<"dl"> {
  layout?: FactListLayout;
  size?: FactListSize;
}

const LIST: Readonly<Record<FactListLayout, string>> = {
  beside: "grid grid-cols-[fit-content(40%)_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1",
  above: "flex flex-col gap-4",
};

const SIZE: Readonly<Record<FactListSize, string>> = {
  body: "text-body text-ink",
  meta: "text-meta text-ink-secondary",
};

/** Quiet labels and their values. It holds Facts, which may come from several components. */
export function FactList({ layout = "beside", size = "body", className, children, ...rest }: FactListProps) {
  return (
    <FactLayout.Provider value={layout}>
      <dl className={cx("min-w-0", LIST[layout], SIZE[size], className)} {...rest}>
        {children}
      </dl>
    </FactLayout.Provider>
  );
}

export interface FactProps extends Omit<ComponentPropsWithRef<"div">, "className"> {
  label: ReactNode;
  /** The value. A long one wraps. */
  children: ReactNode;
  /** What a person would type or paste: a host, a key, a fingerprint. */
  mono?: boolean;
  /** One to three IconButton size="sm", such as copy. They stay at the right end of the value's first line. */
  actions?: ReactNode;
}

const VALUE = "allow-select min-w-0 wrap-break-word";
/** As high as one line of the value, so a taller button sits centered on it. The drawings, not the boxes around them, end on the column's edge. */
const ACTIONS = "-mx-1 flex h-lh shrink-0 items-center gap-0.5";

/** One label with its value. */
export function Fact({ label, mono = false, actions, children, ...rest }: FactProps) {
  const above = useContext(FactLayout) === "above";
  const value = cx(VALUE, mono && "font-mono", isNumeric(children) && "tabular-nums");
  if (above) {
    return (
      <div {...rest}>
        <dt className="text-meta text-ink-muted">{label}</dt>
        {/* With less than 160px left for the value, the buttons go under it. */}
        <dd className="mt-0.5 flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className={cx(value, "flex-[1_1_10rem]")}>{children}</div>
          {actions && <div className={ACTIONS}>{actions}</div>}
        </dd>
      </div>
    );
  }
  return (
    <div {...rest} className="contents">
      <dt className="wrap-break-word text-ink-muted">{label}</dt>
      {/* The buttons are 8px taller than a small line. The margin keeps those of two facts apart. */}
      <dd className={cx("flex min-w-0 items-start gap-2", Boolean(actions) && "my-1")}>
        <div className={cx(value, "flex-1")}>{children}</div>
        {actions && <div className={ACTIONS}>{actions}</div>}
      </dd>
    </div>
  );
}
