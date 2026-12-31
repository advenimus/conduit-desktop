import { useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { IconButton, Menu, MenuItem, Popover, cx, type IconSource } from "@conduit/design-system";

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
  turn,
  startsWithRow = false,
  className,
  children,
}: {
  label: string;
  /** With none there is no menu: only the wrapper stays, so what it holds is not built again when the items come. */
  items: readonly MessageMenuItem[];
  /** Whose message it is. The "..." stands left of yours, and beside the column at the first line of a reply, in the space the transcript keeps there. */
  turn: "user" | "agent";
  /** The reply starts with a folded row, whose words stand 4px lower than those of a text. */
  startsWithRow?: boolean;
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

  const hasMenu = items.length > 0;
  return (
    <div data-chat-turn={turn} data-cv-message-menu={hasMenu ? "" : undefined} onContextMenu={hasMenu ? openAtPointer : undefined} className={cx("group/message relative", className)}>
      {children}
      {hasMenu && (
        <>
          <IconButton
            ref={button}
            icon="ellipsis"
            label={label}
            size="sm"
            className={cx(
              "absolute focus-visible:opacity-100 group-hover/message:opacity-100",
              open ? "opacity-100" : "opacity-0",
              turn === "user" ? "bottom-1.5 -left-7" : cx("-right-6", startsWithRow ? "top-0.5" : "-top-0.5"),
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
        </>
      )}
    </div>
  );
}
