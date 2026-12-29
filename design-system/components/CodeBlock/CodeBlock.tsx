import type { ComponentPropsWithRef, KeyboardEvent, ReactNode } from "react";
import { cx } from "../shared/cx";

export interface CodeBlockProps extends Omit<ComponentPropsWithRef<"pre">, "children"> {
  children: ReactNode;
  /** Controls at the top right, such as a copy IconButton. */
  actions?: ReactNode;
  /** Wraps long lines instead of scrolling sideways: at a space, and inside a word that is longer than the line. Each line is as full as it can be, also in a dialog. */
  wrap?: boolean;
}

/** Cmd or Ctrl and A in the block takes the block alone, as in a field, and not the page with every other key and command on it. */
function selectBlock(e: KeyboardEvent<HTMLPreElement>): void {
  if (e.key.toLowerCase() !== "a" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
  e.preventDefault();
  window.getSelection()?.selectAllChildren(e.currentTarget);
}

/** Commands, keys and output: 12px mono in a well, selectable. One line is as high as a field. */
export function CodeBlock({ children, actions, wrap = false, className, onKeyDown, ...rest }: CodeBlockProps) {
  return (
    <div className="relative">
      <pre
        className={cx(
          "peer allow-select rounded-md bg-well py-2 pl-2.75 font-mono text-meta text-ink focus-ring",
          wrap ? "whitespace-pre-wrap text-wrap wrap-anywhere" : "overflow-x-auto",
          actions != null ? "pr-9" : "pr-2.75",
          className,
        )}
        // Under a click it takes the focus, for Cmd+A. One that scrolls sideways is a stop for the keyboard by itself, and a tabIndex would end that.
        tabIndex={wrap ? -1 : undefined}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (!e.defaultPrevented) selectBlock(e);
        }}
        {...rest}
      >
        <code>{children}</code>
      </pre>
      {/* Filled, so a long line that scrolls sideways passes under the control and not through it. While the block has
          the focus the fill steps inside the ring, and the control stays where it is. */}
      {actions != null && (
        <div className="absolute top-0 right-0 flex items-center gap-1 rounded-md bg-well p-1 peer-focus-visible:top-0.5 peer-focus-visible:right-0.5 peer-focus-visible:p-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}
