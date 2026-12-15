import { useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { IconButton, Menu, MenuItem, Popover, cx, type IconSource } from "../ui";

export interface MessageMenuItem {
  id: string;
  label: string;
  icon: IconSource;
  onSelect: () => void;
  /** Shown as the hint when the item can't run; the item stays in the menu, off. */
  disabledReason?: string;
}

interface Point {
  x: number;
  y: number;
}

function pointAnchor(p: Point, focusTarget: () => void): HTMLElement {
  const box = { x: p.x, y: p.y, left: p.x, top: p.y, right: p.x, bottom: p.y, width: 0, height: 0 };
  return { getBoundingClientRect: () => ({ ...box, toJSON: () => box }), contains: () => false, focus: focusTarget } as unknown as HTMLElement;
}

/**
 * Wraps a message with a "..." button beside it, shown on hover or focus, and the same menu on right-click. The menu opens
 * at the button, or at the pointer when it came from a right-click.
 */
export default function MessageMenu({
  label,
  items,
  align,
  className,
  children,
}: {
  label: string;
  items: readonly MessageMenuItem[];
  /** "end": the "..." sits left of a right-aligned message; "start": in a gutter at the right of a full-width one, inside the column. */
  align: "start" | "end";
  className?: string;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const pointer = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const anchor = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return pointer.current ?? button.current;
      },
      set current(_: HTMLElement | null) {},
    }),
    [],
  );

  const openAtButton = () => {
    pointer.current = null;
    setOpen(true);
  };
  const openAtPointer = (e: MouseEvent) => {
    e.preventDefault();
    pointer.current = pointAnchor({ x: e.clientX, y: e.clientY }, () => button.current?.focus());
    setOpen(true);
  };

  return (
    <div data-cv-message-menu="" onContextMenu={openAtPointer} className={cx("group/message relative", align === "start" && "pr-7", className)}>
      {children}
      <IconButton
        ref={button}
        icon="ellipsis"
        label={label}
        size="sm"
        tone="inherit"
        className={cx(
          "text-ink-muted opacity-0 transition-opacity duration-100 hover:text-ink focus-visible:opacity-100 group-hover/message:opacity-100",
          open && "opacity-100",
          "absolute",
          align === "end" ? "bottom-1 -left-7" : "top-0 right-0",
        )}
        onClick={openAtButton}
      />
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-start" padding={false}>
        <Menu aria-label={label} onClose={() => setOpen(false)}>
          {items.map((item) => (
            <MenuItem key={item.id} icon={item.icon} onSelect={item.onSelect} disabled={item.disabledReason !== undefined} title={item.disabledReason}>
              {item.label}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </div>
  );
}
