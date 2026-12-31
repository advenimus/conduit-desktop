import { createContext, useContext, useId, useLayoutEffect, useRef, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { useMergedRef } from "../shared/refs";
import { enabledItems, rovingIndex } from "../shared/roving";
import { SECTION_LABEL_CLASS } from "../Text/Text";

interface MenuContextValue {
  close: () => void;
}

const MenuContext = createContext<MenuContextValue | null>(null);

const ITEM_SELECTOR = "[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]";
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const TYPEAHEAD_RESET_MS = 500;

// The lit item in Windows' contrast themes, which take its fill away. The one whose side menu is open keeps a thinner line.
const LIT_IN_FORCED_COLORS = "forced-colors:focus:outline-2 forced-colors:focus:-outline-offset-2 forced-colors:focus:outline-[Highlight]";
const OPEN_IN_FORCED_COLORS =
  "forced-colors:aria-expanded:not-focus:outline-1 forced-colors:aria-expanded:not-focus:-outline-offset-1 forced-colors:aria-expanded:not-focus:outline-[Highlight]";

export interface MenuProps extends ComponentPropsWithRef<"div"> {
  /** Called after an item is chosen (unless the item keeps the menu open). */
  onClose?: () => void;
  /** Focus the checked item when the menu mounts, else the first (default). */
  autoFocus?: boolean;
}

/**
 * A menu of actions, inside a Popover (padding={false}). Up, Down, Home, End and typeahead move between
 * items; Enter and Space are the buttons' own; Escape belongs to the Popover's layer.
 */
export function Menu({ onClose, autoFocus = true, className, children, onKeyDown, ref, ...rest }: MenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const setRef = useMergedRef(menuRef, ref);
  const typeahead = useRef({ text: "", at: 0 });

  useLayoutEffect(() => {
    if (!autoFocus) return;
    const items = enabledItems(menuRef.current, ITEM_SELECTOR);
    (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
    // Only on mount: later renders must not pull focus back.
  }, []);

  const moveByTypeahead = (key: string, items: HTMLElement[], current: number) => {
    const now = Date.now();
    const state = typeahead.current;
    const text = now - state.at > TYPEAHEAD_RESET_MS ? key : state.text + key;
    typeahead.current = { text, at: now };
    const needle = text.toLowerCase();
    const ordered = [...items.slice(current + 1), ...items.slice(0, current + 1)];
    ordered.find((item) => (item.textContent ?? "").trim().toLowerCase().startsWith(needle))?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    // A field inside the menu (a custom model id) keeps its own keys: typeahead would swallow the text.
    if ((e.target as Element).closest(EDITABLE_SELECTOR)) return;
    const items = enabledItems(menuRef.current, ITEM_SELECTOR);
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = rovingIndex(e.key, current, items.length, "vertical");
    if (next !== null) {
      e.preventDefault();
      items[next].focus();
      return;
    }
    if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      moveByTypeahead(e.key, items, current);
    }
  };

  return (
    <MenuContext.Provider value={{ close: () => onClose?.() }}>
      <div ref={setRef} role="menu" onKeyDown={handleKeyDown} className={cx("min-w-40 py-1", className)} {...rest}>
        {children}
      </div>
    </MenuContext.Provider>
  );
}

export interface MenuItemProps extends Omit<ComponentPropsWithRef<"button">, "onSelect"> {
  onSelect: () => void;
  icon?: IconSource;
  danger?: boolean;
  /** Keep the menu open after this item runs (toggles). */
  keepOpen?: boolean;
  /** A second line that says what the item means. It wraps. The label alone stays the item's name, and this its description. */
  description?: ReactNode;
  /** Content after the label, right-aligned (a shortcut). Beside a description also a 16px mark, which then stands where the check does (a lock). */
  end?: ReactNode;
  /** Makes the item a menuitemcheckbox (or, with role="menuitemradio", one of a set) with a neutral check glyph on its right. */
  checked?: boolean;
}

/**
 * A <button role="menuitem">: the harness clicks menu items with selector `button`. With aria-haspopup="menu"
 * it is the row of a side menu and stays lit while aria-expanded is true.
 */
export function MenuItem({ onSelect, icon, danger = false, keepOpen = false, description, end, checked, className, children, onMouseMove, ...rest }: MenuItemProps) {
  const menu = useContext(MenuContext);
  const checkable = checked !== undefined;
  const id = useId();
  const twoLines = description != null && description !== false && description !== "";
  // With a name of its own from the caller, the label does not name it a second time.
  const names = twoLines && { "aria-labelledby": rest["aria-label"] ? undefined : `${id}-label`, "aria-describedby": `${id}-description` };
  return (
    <button
      type="button"
      role={checkable ? "menuitemcheckbox" : "menuitem"}
      aria-checked={checkable ? checked : undefined}
      tabIndex={-1}
      onClick={() => {
        onSelect();
        if (!keepOpen) menu?.close();
      }}
      // Not on enter: a list scrolling under a still pointer would take the focus from the arrow keys.
      onMouseMove={(e) => {
        onMouseMove?.(e);
        const item = e.currentTarget;
        if (!item.disabled && document.activeElement !== item) item.focus();
      }}
      className={cx(
        "group/item mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2 text-left text-body disabled:opacity-50",
        twoLines ? "min-h-row-2line py-1" : "h-row",
        LIT_IN_FORCED_COLORS,
        OPEN_IN_FORCED_COLORS,
        danger ? "text-danger focus:bg-(--c-menu-danger-hover-bg)" : "text-ink focus:bg-(--c-menu-hover-bg) aria-expanded:bg-(--c-menu-hover-bg)",
        className,
      )}
      {...names}
      {...rest}
    >
      {icon && <IconSlot icon={icon} className={cx("shrink-0", danger ? "text-danger" : "text-ink-muted")} />}
      {twoLines ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span id={`${id}-label`} className="truncate">
            {children}
          </span>
          <span id={`${id}-description`} className="text-meta wrap-break-word text-ink-muted group-focus/item:text-ink-secondary">
            {description}
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">{children}</span>
      )}
      {end != null && end !== false && (
        <span className={cx("flex shrink-0 items-center text-meta text-ink-muted tabular-nums group-focus/item:text-ink-secondary", !twoLines && "ml-4")}>{end}</span>
      )}
      {checkable && <span className="flex w-4 shrink-0 justify-center text-ink">{checked && <IconSlot icon="check" />}</span>}
    </button>
  );
}

export function MenuSeparator({ className }: { className?: string }) {
  return <div role="separator" className={cx("my-1 h-px bg-hairline forced-colors:bg-[CanvasText]", className)} />;
}

export function MenuHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="presentation" className={cx("flex h-7 items-center px-3", SECTION_LABEL_CLASS, className)}>
      {children}
    </div>
  );
}
