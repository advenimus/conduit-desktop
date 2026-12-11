import type { ReactNode } from "react";
import { useShellStore } from "../../../stores/shellStore";
import PaneResizeHandle from "./PaneResizeHandle";
import AccountFooter from "./AccountFooter";

/**
 * The vault panel on the right of a wide window. Hidden rather than removed, so its tree keeps its place.
 * With the Chats pane hidden it also carries the account footer, which otherwise sits under the chats.
 */
export default function VaultPane({ vaults, accountFooter = false }: { vaults: ReactNode; accountFooter?: boolean }) {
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
      {accountFooter && <AccountFooter />}
      <PaneResizeHandle edge="left" />
    </aside>
  );
}
