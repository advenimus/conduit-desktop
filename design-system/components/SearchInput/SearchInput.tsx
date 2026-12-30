import { useRef, type ComponentPropsWithRef } from "react";
import { SearchIcon } from "../../icons";
import { cx } from "../shared/cx";
import { ariaInvalid, FIELD_BOX } from "../shared/surfaces";
import { IconButton } from "../IconButton/IconButton";
import { useMergedRef } from "../shared/refs";

export interface SearchInputProps extends Omit<ComponentPropsWithRef<"input">, "value" | "onChange" | "type"> {
  value: string;
  onChange: (value: string) => void;
  /** Called after the clear button empties the field. */
  onClear?: () => void;
  wrapperClassName?: string;
}

/** The wrapper shows focus; the inner input is data-bare. */
export function SearchInput({ value, onChange, onClear, wrapperClassName, className, ref, ...rest }: SearchInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const setRef = useMergedRef(inputRef, ref);
  const invalid = ariaInvalid(rest["aria-invalid"]);
  // The padding counts from inside the 1px edge, so the drawings and the words stand where TextInput puts them.
  return (
    <span
      className={cx(
        "flex h-control w-full items-center gap-1.75 pl-2.25 pr-0.75",
        FIELD_BOX,
        "has-[input:focus]:outline-2 has-[input:focus]:-outline-offset-2",
        invalid ? "border-danger has-[input:focus]:outline-danger" : "border-edge has-[input:focus]:outline-(--c-focus)",
        "has-[input:disabled]:border-line has-[input:disabled]:bg-well",
        wrapperClassName,
      )}
    >
      <SearchIcon size={16} className="shrink-0 text-ink-muted" />
      <input
        ref={setRef}
        type="text"
        data-bare=""
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cx(
          "h-full min-w-0 flex-1 bg-transparent text-body text-(--c-input-fg) outline-hidden forced-colors:outline-0 placeholder:text-(--c-input-placeholder) disabled:text-ink-muted",
          className,
        )}
        {...rest}
      />
      {value !== "" && (
        <IconButton
          size="sm"
          icon="close"
          label="Clear search"
          disabled={rest.disabled}
          onClick={() => {
            onChange("");
            onClear?.();
            inputRef.current?.focus();
          }}
        />
      )}
    </span>
  );
}
