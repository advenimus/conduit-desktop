import { useRef, type RefObject } from "react";
import { ListRow, Popover, cx } from "@conduit/design-system";
import PickerHead from "./PickerHead";

/** Stored as the hex value. A colour saved from an older, longer list still shows, as an extra swatch. */
const PRESET_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899"];

// Windows' contrast themes would take the color and the ring away, and both are what the swatch says.
const SWATCH = "size-6 rounded-full ring-offset-2 ring-offset-(--c-overlay) transition-shadow forced-colors:forced-color-adjust-none";

interface ColorPickerProps {
  open: boolean;
  value: string | null;
  onSelect: (color: string | null) => void;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
}

export default function ColorPicker({ open, value, onSelect, onClose, anchorRef }: ColorPickerProps) {
  const chosen = useRef<HTMLButtonElement>(null);
  const pick = (color: string | null) => {
    onSelect(color);
    onClose();
  };

  const swatches = value && !PRESET_COLORS.includes(value) ? [...PRESET_COLORS, value] : PRESET_COLORS;

  return (
    <Popover data-popover="" anchorRef={anchorRef} open={open} onClose={onClose} closeOnEscape={false} initialFocusRef={chosen} padding={false} className="w-70">
      <div className="p-2">
        <PickerHead title="Color" onClose={onClose} />

        <ListRow ref={value === null ? chosen : undefined} wideInset selected={value === null} onClick={() => pick(null)}>
          Use default
        </ListRow>

        <div className="flex flex-wrap justify-between gap-x-1.5 gap-y-2 px-3 pb-2 pt-3">
          {swatches.map((color) => (
            <button
              key={color}
              ref={value === color ? chosen : undefined}
              type="button"
              onClick={() => pick(color)}
              aria-label={color}
              {...(value === color ? { "data-selected": "" } : {})}
              className={cx(SWATCH, value === color ? "ring-2 ring-(--c-accent)" : "hover:ring-2 hover:ring-line-strong")}
              style={{ backgroundColor: color }}
              title={color}
            />
          ))}
        </div>
      </div>
    </Popover>
  );
}
