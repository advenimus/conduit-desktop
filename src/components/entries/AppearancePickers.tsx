import { useRef, useState, type ReactNode } from "react";
import { PaletteIcon } from "@conduit/design-system/icons";
import { Button } from "@conduit/design-system";
import ColorPicker from "./ColorPicker";
import IconPicker from "./IconPicker";

interface AppearancePickersProps {
  /** The entry's chip or the folder's drawing, as it will look. */
  preview: ReactNode;
  customIcon: string | null;
  setCustomIcon: (v: string | null) => void;
  customColor: string | null;
  setCustomColor: (v: string | null) => void;
}

const ICON_LABELS = ["Default icon", "Custom icon"] as const;
const COLOR_LABELS = ["Default color", "Custom color"] as const;

/** The Appearance row of the entry and folder forms: a preview, then the icon and color pickers. */
export default function AppearancePickers({ preview, customIcon, setCustomIcon, customColor, setCustomColor }: AppearancePickersProps) {
  const [open, setOpen] = useState<"icon" | "color" | null>(null);
  const iconBtnRef = useRef<HTMLButtonElement>(null);
  const colorBtnRef = useRef<HTMLButtonElement>(null);
  const toggle = (picker: "icon" | "color") => setOpen((current) => (current === picker ? null : picker));
  const close = () => setOpen(null);

  return (
    <div className="flex items-center gap-2">
      <span className="mr-1 flex shrink-0">{preview}</span>

      <Button ref={iconBtnRef} icon="icons" onClick={() => toggle("icon")}>
        {customIcon ? ICON_LABELS[1] : ICON_LABELS[0]}
      </Button>
      <IconPicker open={open === "icon"} value={customIcon} onSelect={setCustomIcon} onClose={close} customColor={customColor} anchorRef={iconBtnRef} />

      <Button ref={colorBtnRef} onClick={() => toggle("color")}>
        {customColor ? (
          // As large as the palette drawing, so the button keeps its width when a color is picked.
          <span className="flex size-4 shrink-0 items-center justify-center">
            <span className="size-3 rounded-full forced-colors:forced-color-adjust-none" style={{ backgroundColor: customColor }} />
          </span>
        ) : (
          <PaletteIcon size={16} className="shrink-0" />
        )}
        {customColor ? COLOR_LABELS[1] : COLOR_LABELS[0]}
      </Button>
      <ColorPicker open={open === "color"} value={customColor} onSelect={setCustomColor} onClose={close} anchorRef={colorBtnRef} />
    </div>
  );
}
