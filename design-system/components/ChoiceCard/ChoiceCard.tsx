import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { CheckIcon } from "../../icons";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { useMergedRef } from "../shared/refs";
import { enabledItems, rovingIndex } from "../shared/roving";
import { SELECTED_OUTLINE } from "../shared/surfaces";

interface ChoiceGroupContextValue {
  value: string;
  /** False until a card matches the value; then every card stays reachable with Tab. */
  anyChecked: boolean;
  onChange: (value: string) => void;
}

const ChoiceGroupContext = createContext<ChoiceGroupContextValue | null>(null);

export interface ChoiceGroupProps<T extends string> extends Omit<ComponentPropsWithRef<"div">, "onChange"> {
  value: T;
  onChange: (value: T) => void;
  columns?: 2 | 3 | 4;
}

const COLUMNS = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4" } as const;

/** A grid of ChoiceCards with radio semantics: arrows move and select. The 3px padding holds the cards' outside focus ring, and the margin takes it back at the sides. */
export function ChoiceGroup<T extends string>({ value, onChange, columns = 3, className, children, ref, ...rest }: ChoiceGroupProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null);
  const setRef = useMergedRef(groupRef, ref);
  const [anyChecked, setAnyChecked] = useState(true);

  useLayoutEffect(() => {
    const found = groupRef.current?.querySelector('[role=radio][aria-checked="true"]') != null;
    if (found !== anyChecked) setAnyChecked(found);
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const cards = enabledItems(groupRef.current, "[role=radio]");
    const next = rovingIndex(e.key, cards.indexOf(document.activeElement as HTMLElement), cards.length, "both");
    if (next === null) return;
    e.preventDefault();
    const target = cards[next];
    target.focus();
    if (target.dataset.cvChoice !== undefined) onChange(target.dataset.cvChoice as T);
  };

  const context: ChoiceGroupContextValue = { value, anyChecked, onChange: (next) => onChange(next as T) };
  return (
    <div ref={setRef} role="radiogroup" onKeyDown={onKeyDown} className={cx("-mx-0.75 grid gap-2 p-0.75", COLUMNS[columns], className)} {...rest}>
      <ChoiceGroupContext.Provider value={context}>{children}</ChoiceGroupContext.Provider>
    </div>
  );
}

export interface ChoiceCardProps extends Omit<ComponentPropsWithRef<"button">, "value" | "children"> {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  /** A preview above the label (scheme swatch, icon strip). */
  children?: ReactNode;
}

/** Selection is neutral: a stronger line and a check after the label, never the accent. */
export function ChoiceCard({ value, label, description, children, className, disabled, ...rest }: ChoiceCardProps) {
  const group = useContext(ChoiceGroupContext);
  const checked = group?.value === value;
  const focusable = checked || group?.anyChecked === false;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      tabIndex={focusable ? 0 : -1}
      data-cv-choice={value}
      data-selected={checked ? "" : undefined}
      disabled={disabled}
      onClick={() => group?.onChange(value)}
      className={cx(
        "flex flex-col gap-2 rounded-lg border bg-transparent p-3 text-left focus-ring-outside disabled:opacity-50",
        COLOR_TRANSITION,
        checked ? cx("border-ink-muted", SELECTED_OUTLINE) : "border-line enabled:hover:border-line-strong enabled:active:bg-hover",
        className,
      )}
      {...rest}
    >
      {children}
      <span className="flex flex-col gap-0.5">
        <span className="flex items-center gap-2 text-body font-medium text-ink">
          <span className="min-w-0 flex-1">{label}</span>
          {checked && <CheckIcon size={16} className="shrink-0" />}
        </span>
        {description && <span className="text-meta text-pretty text-ink-muted">{description}</span>}
      </span>
    </button>
  );
}
