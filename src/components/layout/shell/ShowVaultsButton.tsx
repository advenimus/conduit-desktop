import { useShellStore } from "../../../stores/shellStore";
import { IconButton } from "../../ui";

/** Brings a hidden vault panel back; it sits at the tab strip's end, beside where the panel opens. */
export default function ShowVaultsButton() {
  const vaultsOpen = useShellStore((s) => s.vaultsOpen);
  const toggleVaults = useShellStore((s) => s.toggleVaults);
  if (vaultsOpen) return null;
  return (
    <IconButton
      icon="shieldLock"
      label="Show vaults"
      title="Show vaults (Ctrl+B)"
      data-cv-sidebar-toggle=""
      aria-expanded={false}
      className="-ml-1 mr-2"
      onClick={toggleVaults}
    />
  );
}
