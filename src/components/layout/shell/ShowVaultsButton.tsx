import { useShellStore } from "../../../stores/shellStore";
import { IconButton } from "@conduit/design-system";
import { withShortcut } from "../../../lib/shortcutLabel";

/** Brings a hidden vault panel back; it sits at the tab strip's end, beside where the panel opens. */
export default function ShowVaultsButton() {
  const vaultsOpen = useShellStore((s) => s.vaultsOpen);
  const toggleVaults = useShellStore((s) => s.toggleVaults);
  if (vaultsOpen) return null;
  return (
    <IconButton
      icon="shieldLock"
      label="Show vaults"
      title={withShortcut("Show vaults", { key: "b" })}
      data-cv-sidebar-toggle=""
      aria-expanded={false}
      className="mr-1"
      onClick={toggleVaults}
    />
  );
}
