import type { ReactNode } from "react";
import { useShellStore } from "../../../stores/shellStore";
import PaneResizeHandle from "./PaneResizeHandle";

/** The vault panel on the right of a wide window. Hidden rather than removed, so its tree keeps its place. */
export default function VaultPane({ vaults }: { vaults: ReactNode }) {
  const open = useShellStore((s) => s.vaultsOpen);
  const width = useShellStore((s) => s.vaultWidth);
  return (
    <aside
      aria-label="Vaults"
      hidden={!open}
      data-cv-shell-vaults=""
      className="relative flex shrink-0 flex-col border-l border-divider bg-sidebar"
      style={{ width }}
    >
      <div data-cv-shell-slot="" className="flex min-h-0 flex-1 flex-col">
        {vaults}
      </div>
      <PaneResizeHandle edge="left" />
    </aside>
  );
}
