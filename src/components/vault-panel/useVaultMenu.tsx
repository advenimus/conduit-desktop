import { useCallback, useState, type ReactNode } from "react";
import { showContextMenu } from "../../utils/contextMenu";
import { useTeamStore } from "../../stores/teamStore";
import ConfirmDialog from "../common/ConfirmDialog";
import ChangePasswordDialog from "../vault/ChangePasswordDialog";
import RenameVaultDialog from "../vault/RenameVaultDialog";
import type { PanelVault } from "./panel-vaults";
import { bringToFront } from "./useVaultSections";
import { REMOVE_TITLE, closeSection, heldId, removeMessage, removeSection, revealSection } from "./vault-actions";
import { parseVaultMenuAction, revealLabelFor, vaultMenuItems, type VaultMenuAction } from "./vault-menu";

interface Handlers {
  readonly lock: (vault: PanelVault) => void;
  readonly unlock: (vault: PanelVault) => void;
  readonly settings: (vault: PanelVault) => void;
}

type Asking = { readonly kind: "rename" | "change-password" | "remove"; readonly vault: PanelVault };

function platformName(): string {
  return typeof navigator === "undefined" ? "" : navigator.platform;
}

export interface VaultMenu {
  readonly open: (vault: PanelVault, x: number, y: number, anchorRight: boolean) => void;
  /** The dialogs the menu's items open; drawn once by the panel. */
  readonly dialogs: ReactNode;
}

/** The per-vault menu of the Vaults panel (right-click or the "..." button) and the dialogs its items open. */
export function useVaultMenu(handlers: Handlers): VaultMenu {
  const [asking, setAsking] = useState<Asking | null>(null);
  const myRole = useTeamStore((s) => s.myRole);
  const myVaultRole = useTeamStore((s) => s.myVaultRole);

  const run = useCallback(
    (action: VaultMenuAction, vault: PanelVault) => {
      switch (action) {
        case "unlock":
          return handlers.unlock(vault);
        case "lock":
          return handlers.lock(vault);
        case "settings":
          return handlers.settings(vault);
        case "reveal":
          return void revealSection(vault);
        case "close":
          return void closeSection(vault);
        case "change-password": {
          // The dialog's sync options read the vault in front, so this vault comes to front first.
          const id = heldId(vault);
          return void (id === null ? Promise.resolve() : bringToFront(id)).then(() => setAsking({ kind: action, vault }));
        }
        default:
          return setAsking({ kind: action, vault });
      }
    },
    [handlers],
  );

  const open = useCallback(
    async (vault: PanelVault, x: number, y: number, anchorRight: boolean) => {
      const canRenameTeamVault = myRole === "admin" || (vault.front && myVaultRole === "admin");
      const items = vaultMenuItems(vault, { canRenameTeamVault, revealLabel: revealLabelFor(platformName()) });
      if (items.length === 0) return;
      const action = parseVaultMenuAction(await showContextMenu(x, y, items, { anchorRight }));
      if (action !== null) run(action, vault);
    },
    [myRole, myVaultRole, run],
  );

  const close = () => setAsking(null);
  const passwordVaultId = asking?.kind === "change-password" ? heldId(asking.vault) : null;
  const dialogs = asking && (
    <>
      {asking.kind === "rename" && <RenameVaultDialog vault={asking.vault} onClose={close} />}
      {passwordVaultId !== null && <ChangePasswordDialog vaultId={passwordVaultId} onClose={close} />}
      {asking.kind === "remove" && (
        <ConfirmDialog
          title={REMOVE_TITLE}
          message={removeMessage(asking.vault)}
          confirmLabel="Remove"
          variant="danger"
          onConfirm={() => {
            const vault = asking.vault;
            close();
            void removeSection(vault);
          }}
          onCancel={close}
        />
      )}
    </>
  );

  return { open: (vault, x, y, anchorRight) => void open(vault, x, y, anchorRight), dialogs };
}
