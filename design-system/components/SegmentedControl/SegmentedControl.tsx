import { useRef, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { useMergedRef } from "../shared/refs";
import { PLATE, SELECTED_OUTLINE } from "../shared/surfaces";
import { enabledItems, rovingIndex } from "../shared/roving";

// Pressed is the see-through gray of a toolbar button: Selected is all but the same gray as the track.
// A contrast theme draws a see-through line too, and only the chosen one may have a box.
const UNCHOSEN = "border border-transparent forced-colors:border-[Canvas] text-ink-muted enabled:hover:bg-hover enabled:hover:text-ink enabled:active:bg-toolbar-hover";

export interface SegmentOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: IconSource;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> extends Omit<ComponentPropsWithRef<"div">, "onChange"> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
}

/** As tall as a button: the track's 3px on each side of a small control. One neutral style for every segmented choice: a radiogroup where arrows move and select. */
export function SegmentedControl<T extends string>({ options, value, onChange, className, ref, ...rest }: SegmentedControlProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null);
  const setRef = useMergedRef(groupRef, ref);
  const hasChecked = options.some((o) => o.value === value);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const radios = enabledItems(groupRef.current, "[role=radio]");
    const next = rovingIndex(e.key, radios.indexOf(document.activeElement as HTMLElement), radios.length, "both");
    if (next === null) return;
    e.preventDefault();
    const target = radios[next];
    target.focus();
    const option = options.find((o) => o.value === target.dataset.value);
    if (option) onChange(option.value);
  };

  return (
    <div
      ref={setRef}
      role="radiogroup"
      onKeyDown={onKeyDown}
      className={cx("inline-flex gap-0.5 rounded-md bg-well p-0.75", className)}
      {...rest}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked || (!hasChecked && index === 0) ? 0 : -1}
            disabled={option.disabled}
            data-value={option.value}
            onClick={() => onChange(option.value)}
            className={cx(
              "inline-flex h-control-sm items-center justify-center gap-1.5 whitespace-nowrap rounded text-meta font-medium select-none disabled:opacity-50 focus-ring",
              COLOR_TRANSITION,
              // A drawing has empty space in its box, so its side takes 2px less.
              option.icon ? "pl-2 pr-2.5" : "px-2.5",
              checked ? cx(PLATE, SELECTED_OUTLINE) : UNCHOSEN,
            )}
          >
            {option.icon && <IconSlot icon={option.icon} className="shrink-0" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
