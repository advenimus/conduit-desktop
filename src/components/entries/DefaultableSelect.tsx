/**
 * A select that adds a "Default (current value)" first option.
 * When "Default" is selected, the value is set to undefined (inherit from global defaults).
 */
import type { ChangeEvent } from "react";
import { Select } from "@conduit/design-system";

interface DefaultableSelectProps<T extends string | number> {
  value: T | undefined;
  defaultLabel: string;
  options: { value: T; label: string }[];
  onChange: (value: T | undefined) => void;
  className?: string;
  id?: string;
  "aria-label"?: string;
  /** For options too long to be read whole in the closed select: the chosen one is its tooltip. */
  titled?: boolean;
}

const SENTINEL = "__default__";

export default function DefaultableSelect<T extends string | number>({
  value,
  defaultLabel,
  options,
  onChange,
  className,
  id,
  "aria-label": ariaLabel,
  titled = false,
}: DefaultableSelectProps<T>) {
  const selectValue = value === undefined ? SENTINEL : String(value);

  const chosen = value === undefined ? `Default (${defaultLabel})` : options.find((o) => o.value === value)?.label;

  const handleChange = (e: ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === SENTINEL) {
      onChange(undefined);
      return;
    }
    const matched = options.find((o) => String(o.value) === e.target.value);
    if (matched) onChange(matched.value);
  };

  return (
    // Wide enough for the longest of them, "Default (32-bit (true color))", and the same on every page.
    <div className="w-60">
      <Select id={id} value={selectValue} onChange={handleChange} className={className} aria-label={ariaLabel} title={titled ? chosen : undefined}>
        <option value={SENTINEL}>Default ({defaultLabel})</option>
        {options.map((opt) => (
          <option key={String(opt.value)} value={String(opt.value)}>
            {opt.label}
          </option>
        ))}
      </Select>
    </div>
  );
}
