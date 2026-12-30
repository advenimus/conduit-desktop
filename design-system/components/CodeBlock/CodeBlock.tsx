import { isValidElement, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "../shared/cx";

export interface CodeBlockProps extends Omit<ComponentPropsWithRef<"pre">, "children"> {
  children: ReactNode;
  /** Controls at the top right, such as a copy IconButton. */
  actions?: ReactNode;
  /** A title over the code, such as its language. The actions then stand on that row, and nothing lies over the code. */
  header?: ReactNode;
  /** For the header's row, such as a hook a test finds it by. */
  headerProps?: Omit<ComponentPropsWithRef<"div">, "children" | "className"> & { [hook: `data-${string}`]: string };
  /** Wraps long lines instead of scrolling sideways: at a space, and inside a word that is longer than the line. Each line is as full as it can be, also in a dialog. */
  wrap?: boolean;
}

/** Cmd or Ctrl and A in the block takes the block alone, as in a field, and not the page with every other key and command on it. */
function selectBlock(e: KeyboardEvent<HTMLPreElement>): void {
  if (e.key.toLowerCase() !== "a" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
  e.preventDefault();
  window.getSelection()?.selectAllChildren(e.currentTarget);
}

/** Commands, keys and output: 12px mono in a well, selectable. One line without a header is as high as a field. */
export function CodeBlock({ children, actions, header, headerProps, wrap = false, className, tabIndex, onKeyDown, onMouseDown, onBlur, ...rest }: CodeBlockProps) {
  const headed = header != null;
  const overlaid = !headed && actions != null;
  // A wrapped block takes the focus under a click by itself. One that scrolls sideways is a stop for the keyboard only while it
  // has no tabIndex, so it gets one for the click and loses it when the focus leaves.
  const borrowsFocus = !wrap && tabIndex === undefined;
  const code = (
    <pre
      className={cx(
        "allow-select font-mono text-meta text-ink focus-ring",
        headed ? "-mt-1 rounded-md px-3 pt-1 pb-3" : "peer rounded-md bg-well py-2 pl-2.75",
        wrap ? "whitespace-pre-wrap text-wrap wrap-anywhere" : "overflow-x-auto",
        !headed && (overlaid ? "pr-9" : "pr-2.75"),
        className,
      )}
      tabIndex={tabIndex ?? (wrap ? -1 : undefined)}
      onMouseDown={(e) => {
        onMouseDown?.(e);
        if (borrowsFocus) e.currentTarget.tabIndex = -1;
      }}
      onBlur={(e) => {
        onBlur?.(e);
        if (borrowsFocus) e.currentTarget.removeAttribute("tabindex");
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (!e.defaultPrevented) selectBlock(e);
      }}
      {...rest}
    >
      {isValidElement(children) && children.type === "code" ? children : <code>{children}</code>}
    </pre>
  );
  if (headed) {
    return (
      <div className="overflow-hidden rounded-md bg-well">
        <div {...headerProps} className="relative flex h-7 items-center justify-between gap-2 pl-3 pr-1">
          <span className="min-w-0 truncate text-meta text-ink-muted">{header}</span>
          {actions != null && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
        </div>
        {code}
      </div>
    );
  }
  return (
    <div className="relative">
      {code}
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
