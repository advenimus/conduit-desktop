import { useRef, useEffect, type RefObject } from "react";
import { createPortal } from "react-dom";
import { usePopoverPosition } from "../../hooks/usePopoverPosition";
import { IconButton, cx, useLayer } from "../ui";
import { PICKER_PANEL, PICKER_TITLE, defaultRowClass } from "./pickerChrome";

/** Stored as the hex value. A colour saved from an older, longer list still shows, as an extra swatch. */
const PRESET_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899"];

const SWATCH = "size-6 rounded-full ring-offset-2 ring-offset-(--c-overlay) transition-shadow duration-100";

interface ColorPickerProps {
  value: string | null;
  onSelect: (color: string | null) => void;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
}

const PICKER_SIZE = { width: 280, height: 144 };

export default function ColorPicker({ value, onSelect, onClose, anchorRef }: ColorPickerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = usePopoverPosition(anchorRef, PICKER_SIZE);
  // Above the dialog that opened it, so Tab reaches the picker; Escape does nothing here, as before.
  useLayer({ ref });

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current && !ref.current.contains(target) &&
          anchorRef.current && !anchorRef.current.contains(target)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [onClose, anchorRef]);

  const pick = (color: string | null) => {
    onSelect(color);
    onClose();
  };

  const swatches = value && !PRESET_COLORS.includes(value) ? [...PRESET_COLORS, value] : PRESET_COLORS;

  return createPortal(
    <div ref={ref} data-popover className={cx(PICKER_PANEL, "w-70 p-3")} style={{ top: pos.top, left: pos.left }}>
      <div className="mb-2 flex items-center justify-between">
        <span className={PICKER_TITLE}>Color</span>
        <IconButton size="sm" icon="close" label="Close" onClick={onClose} />
      </div>

      <button
        type="button"
        onClick={() => pick(null)}
        {...(value === null ? { "data-selected": "" } : {})}
        className={cx(defaultRowClass(value === null), "mb-2")}
      >
        Use default
      </button>

      <div className="flex flex-wrap gap-2">
        {swatches.map((color) => (
          <button
            key={color}
            type="button"
            onClick={() => pick(color)}
            aria-label={color}
            {...(value === color ? { "data-selected": "" } : {})}
            className={cx(SWATCH, value === color ? "ring-2 ring-(--c-accent)" : "hover:ring-2 hover:ring-(--c-control-border)")}
            style={{ backgroundColor: color }}
            title={color}
          />
        ))}
      </div>
    </div>,
    document.body,
  );
}
