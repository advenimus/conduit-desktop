import type { CSSProperties } from "react";
import { IconButton } from "../ui";

const NO_DRAG_REGION = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** The Hub has no tab bar, so Settings, and through it Account and Sign out, would otherwise need an open vault. */
export default function HubSettingsButton() {
  return (
    <div className="absolute right-3 top-1.5 z-10" style={NO_DRAG_REGION}>
      <IconButton
        icon="settings"
        label="Settings"
        onClick={() => document.dispatchEvent(new CustomEvent("conduit:settings"))}
      />
    </div>
  );
}
