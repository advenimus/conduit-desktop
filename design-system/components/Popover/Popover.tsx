import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { usePopoverPosition } from "../../hooks/usePopoverPosition";
import { useHostFreeze } from "../../hooks/useHostHolds";
import { cx } from "../shared/cx";
import { tabbables } from "../shared/focusables";
import { anchorControl, registerPanel } from "../shared/focusTrail";
import { useLayer } from "../shared/layers";
import { useMergedRef } from "../shared/refs";
import { FLOATING } from "../shared/surfaces";

export type PopoverPlacement = "bottom-start" | "bottom-end" | "top-start";

export interface PopoverProps extends Omit<ComponentPropsWithRef<"div">, "children"> {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  /** False: Escape does not call onClose, but the popover's layer still swallows it, so a dialog under it stays open. */
  closeOnEscape?: boolean;
  /**
   * What takes the focus when it opens. Without it a popover opened with the keyboard gives it to its first control, and
   * one opened with the pointer leaves it on the button. A Menu, or anything in it that takes the focus itself, comes first.
   */
  initialFocusRef?: RefObject<HTMLElement | null>;
  placement?: PopoverPlacement;
  /** "auto" freezes native web views only while the panel overlaps a pane's [data-cv-session-area]. */
  freeze?: "auto" | boolean;
  /** False drops the panel's 4px padding, for a Menu, which brings its own. */
  padding?: boolean;
  children: ReactNode;
}

interface Size {
  width: number;
  height: number;
}

const EDGE = 8;
const GAP = 4;
// A little longer than --c-motion-close, in case animationend never fires.
const EXIT_FALLBACK_MS = 200;

/**
 * usePopoverPosition places content below the anchor's left edge and flips it above when it does not
 * fit. The other placements hand it an adjusted anchor rectangle instead of duplicating its rules.
 */
function rect(left: number, top: number, width: number, height: number): DOMRect {
  const r = { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
  return { ...r, toJSON: () => r };
}

function placedRect(anchor: DOMRect, placement: PopoverPlacement, size: Size): DOMRect {
  if (placement === "bottom-end") return rect(anchor.right - size.width, anchor.top, size.width, anchor.height);
  if (placement === "top-start" && anchor.top - size.height - GAP >= EDGE) {
    return rect(anchor.left, anchor.top, anchor.width, window.innerHeight - anchor.top);
  }
  return anchor;
}

function usePlacedAnchor(anchorRef: RefObject<HTMLElement | null>, placement: PopoverPlacement, size: RefObject<Size>): RefObject<HTMLElement | null> {
  return useMemo(
    () => ({
      get current() {
        const anchor = anchorRef.current;
        if (!anchor) return null;
        return { getBoundingClientRect: () => placedRect(anchor.getBoundingClientRect(), placement, size.current) } as unknown as HTMLElement;
      },
    }),
    [anchorRef, placement, size],
  );
}

export function overlapsSessionArea(panel: HTMLElement): boolean {
  const r = panel.getBoundingClientRect();
  return Array.from(document.querySelectorAll("[data-cv-session-area]")).some((area) => {
    const c = area.getBoundingClientRect();
    return r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top;
  });
}

/** Whether the keyboard is on the control, and not only the focus a click left there. */
function hasKeyboard(control: HTMLElement | null): boolean {
  return control !== null && control === document.activeElement && control.matches(":focus-visible");
}

/** A panel on the button that opened it: portal, layer stack, closes on a press outside and when Tab leaves it. It pops in and fades out. */
export function Popover(props: PopoverProps) {
  const [present, setPresent] = useState(props.open);
  if (props.open && !present) setPresent(true);
  if (!present) return null;
  return <PopoverPanel {...props} onExited={() => setPresent(false)} />;
}

function PopoverPanel({
  anchorRef,
  open,
  onClose,
  closeOnEscape = true,
  initialFocusRef,
  placement = "bottom-start",
  freeze = "auto",
  padding = true,
  onExited,
  className,
  style,
  children,
  ref,
  ...rest
}: PopoverProps & { onExited: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const setPanelRef = useMergedRef(panelRef, ref);
  // For a menu at the pointer, which hangs on no button.
  const [focusedBefore] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const goesBackTo = useCallback(() => anchorControl(anchorRef.current) ?? focusedBefore, [anchorRef, focusedBefore]);
  const sizeRef = useRef<Size>({ width: 0, height: 0 });
  const [size, setSize] = useState<Size>(sizeRef.current);
  const [overSessionArea, setOverSessionArea] = useState(false);
  const placedAnchor = usePlacedAnchor(anchorRef, placement, sizeRef);
  const pos = usePopoverPosition(placedAnchor, size);

  // Not tied to `open`: the panel still paints while it plays cv-pop-out, and a web view shown again
  // during that time would cover it. The freeze ends when the panel unmounts.
  useHostFreeze(freeze === true || (freeze === "auto" && overSessionArea), "popover");
  useLayer({ ref: panelRef, onEscape: closeOnEscape ? onClose : undefined, active: open, tabOut: { anchorRef, goesBackTo, onLeave: onClose } });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = () => {
      const next = { width: panel.offsetWidth, height: panel.offsetHeight };
      if (next.width === sizeRef.current.width && next.height === sizeRef.current.height) return;
      sizeRef.current = next;
      setSize(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (panelRef.current) setOverSessionArea(overlapsSessionArea(panelRef.current));
  }, [pos.top, pos.left, size]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, [open, onClose, anchorRef]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    if (!panel.contains(document.activeElement)) {
      const target = initialFocusRef?.current ?? (hasKeyboard(anchorControl(anchorRef.current)) ? tabbables([panel])[0] : null);
      target?.focus({ preventScroll: true });
    }
    return registerPanel(panel, goesBackTo);
  }, [open, anchorRef, initialFocusRef, goesBackTo]);

  useLayoutEffect(() => {
    if (open) return;
    const panel = panelRef.current;
    const active = document.activeElement;
    if (panel && (panel.contains(active) || active === document.body)) goesBackTo()?.focus();
    const timer = window.setTimeout(onExited, EXIT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
    // onExited only unmounts this panel; a new identity must not restart the exit.
  }, [open]);

  const anchorTop = anchorRef.current?.getBoundingClientRect().top ?? 0;
  const origin: CSSProperties["transformOrigin"] = `${pos.top < anchorTop ? "bottom" : "top"} ${placement === "bottom-end" ? "right" : "left"}`;

  return createPortal(
    <div
      ref={setPanelRef}
      aria-hidden={open ? undefined : true}
      inert={!open}
      onAnimationEnd={() => {
        if (!open) onExited();
      }}
      style={{ position: "fixed", top: pos.top, left: pos.left, transformOrigin: origin, ...style }}
      className={cx(
        "z-(--c-z-popover)",
        FLOATING,
        padding && "p-1",
        open ? "animate-pop-in" : "pointer-events-none animate-pop-out",
        className,
      )}
      {...rest}
    >
      {children}
    </div>,
    document.body,
  );
}
