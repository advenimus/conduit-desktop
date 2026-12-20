import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";

export interface CodeBlockProps extends Omit<ComponentPropsWithRef<"pre">, "children"> {
  children: ReactNode;
  /** Controls at the top right, such as a copy IconButton. */
  actions?: ReactNode;
  /** Wraps long lines instead of scrolling sideways (keys, fingerprints). */
  wrap?: boolean;
}

/** Commands, keys and output: mono 12/16 in a recessed well, 6px radius, selectable. */
export function CodeBlock({ children, actions, wrap = false, className, ...rest }: CodeBlockProps) {
  return (
    <div className="relative">
      <pre
        className={cx(
          "allow-select rounded-md bg-code px-3 py-2 font-mono text-meta text-ink-secondary",
          wrap ? "whitespace-pre-wrap break-all" : "overflow-x-auto",
          actions != null && "pr-10",
          className,
        )}
        {...rest}
      >
        <code>{children}</code>
      </pre>
      {actions != null && <div className="absolute right-1 top-1 flex items-center gap-1">{actions}</div>}
    </div>
  );
}
