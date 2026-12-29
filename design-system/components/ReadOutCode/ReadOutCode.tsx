import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "../shared/cx";

export interface ReadOutCodeProps extends Omit<ComponentPropsWithRef<"div">, "children"> {
  /** The code, in groups a person can say in one breath. */
  children: ReactNode;
  /** A small IconButton at the right end, such as Copy. It stays out of a selection of the code. */
  action?: ReactNode;
}

/** A code a person reads out, compares or types on another screen: large mono in a well, centered. */
export function ReadOutCode({ children, action, className, ...rest }: ReadOutCodeProps) {
  return (
    <div className={cx("relative w-full", className)}>
      <div
        className={cx(
          "select-all rounded-md bg-well py-3 text-center font-mono text-title font-semibold text-balance wrap-break-word tabular-nums text-ink",
          // The same room on both sides, so the code stays centered beside its button.
          action ? "px-10" : "px-4",
        )}
        {...rest}
      >
        {children}
      </div>
      {action && <div className="absolute inset-y-0 right-2 flex items-center">{action}</div>}
    </div>
  );
}
