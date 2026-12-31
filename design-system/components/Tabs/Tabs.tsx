import { useRef, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { selectionAttributes } from "../ListRow/ListRow";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { useMergedRef } from "../shared/refs";
import { enabledItems, rovingIndex } from "../shared/roving";
import { DISABLED, SELECTED_LINE, SELECTED_OUTLINE } from "../shared/surfaces";

export interface TabItem<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: IconSource;
  disabled?: boolean;
}

export type TabsVariant = "panel" | "underline";

export interface TabsProps<T extends string> extends Omit<ComponentPropsWithRef<"div">, "onChange"> {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  variant?: TabsVariant;
  /** Links each tab to the TabPanel with the same idBase and value (aria-controls). */
  idBase?: string;
}

const STRIP: Readonly<Record<TabsVariant, string>> = {
  panel: "flex h-part-title items-center gap-1 px-1",
  underline: "flex h-part-title items-center gap-4 border-b border-hairline px-2 pb-px",
};

const TAB = cx("flex h-control-sm items-center rounded-md text-body font-medium focus-ring", DISABLED, COLOR_TRANSITION);
const QUIET = "text-(--c-tab-fg) hover:bg-hover hover:text-(--c-tab-fg-hover) active:bg-selected";

// The side padding keeps the focus ring off the letters and is taken back by the margin, so words stay where they were.
// The line under the chosen tab is as wide as its words and lies on the strip's own rule.
const LINE = cx("after:absolute after:inset-x-1.5 after:-bottom-1.5 after:h-0.5 after:bg-(--c-tab-underline)", SELECTED_LINE);

const LOOK: Readonly<Record<TabsVariant, { base: string; selected: string; rest: string }>> = {
  panel: { base: "gap-2 px-2.5", selected: cx("bg-selected text-(--c-tab-fg-active)", SELECTED_OUTLINE), rest: QUIET },
  underline: { base: "relative -mx-1.5 gap-1.5 px-1.5", selected: cx("text-(--c-tab-fg-active)", LINE), rest: QUIET },
};

function tabClasses(variant: TabsVariant, selected: boolean): string {
  const look = LOOK[variant];
  return cx(TAB, look.base, selected ? look.selected : look.rest);
}

export const tabId = (idBase: string, value: string) => `${idBase}-tab-${value}`;
export const tabPanelId = (idBase: string, value: string) => `${idBase}-panel-${value}`;

/** role=tablist with automatic activation: Left, Right, Home and End move and select. */
export function Tabs<T extends string>({ items, value, onChange, variant = "panel", idBase, className, ref, ...rest }: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const setRef = useMergedRef(listRef, ref);
  const hasSelected = items.some((i) => i.value === value);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = enabledItems(listRef.current, "[role=tab]");
    const next = rovingIndex(e.key, tabs.indexOf(document.activeElement as HTMLElement), tabs.length, "horizontal");
    if (next === null) return;
    e.preventDefault();
    const target = tabs[next];
    target.focus();
    const item = items.find((i) => i.value === target.dataset.value);
    if (item) onChange(item.value);
  };

  return (
    <div ref={setRef} role="tablist" onKeyDown={onKeyDown} className={cx(STRIP[variant], className)} {...rest}>
      {items.map((item, index) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={idBase ? tabId(idBase, item.value) : undefined}
            aria-controls={idBase ? tabPanelId(idBase, item.value) : undefined}
            aria-selected={selected}
            {...selectionAttributes(selected, "tab")}
            tabIndex={selected || (!hasSelected && index === 0) ? 0 : -1}
            disabled={item.disabled}
            data-value={item.value}
            onClick={() => onChange(item.value)}
            className={tabClasses(variant, selected)}
          >
            {item.icon && <IconSlot icon={item.icon} className="shrink-0" />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps extends ComponentPropsWithRef<"div"> {
  idBase: string;
  value: string;
}

export function TabPanel({ idBase, value, children, ...rest }: TabPanelProps) {
  return (
    <div role="tabpanel" id={tabPanelId(idBase, value)} aria-labelledby={tabId(idBase, value)} {...rest}>
      {children}
    </div>
  );
}
