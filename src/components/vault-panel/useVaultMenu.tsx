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
import { opensAtStartup, useStartupVaultStore, type StartupVaultChoice } from "../../stores/startupVaultStore";
import { addStartup, removeStartup } from "../vault/recentVaultMenu";

/** The startup list's name for the vault of a row. */
function startupChoice(vault: PanelVault): StartupVaultChoice | null {
  if (vault.kind === "personal" && vault.path) return { kind: "personal", path: vault.path };
  if (vault.kind === "team" && vault.teamVaultId) return { kind: "team", teamVaultId: vault.teamVaultId };
  return null;
}

/** Settings > Vaults on this vault. */
export function openVaultSettings(vaultId: string): void {
  document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "security", vaultId } }));
}

interface Handlers {
  readonly lock: (vault: PanelVault) => void;
  readonly unlock: (vault: PanelVault) => void;
  /** A team vault's members, folder access and activity. */
  readonly members: (vault: PanelVault) => void;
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
  const teamId = useTeamStore((s) => s.team?.id);
  const teamVaults = useTeamStore((s) => s.teamVaults);

  const run = useCallback(
    (action: VaultMenuAction, vault: PanelVault) => {
      switch (action) {
        case "unlock":
          return handlers.unlock(vault);
        case "lock":
          return handlers.lock(vault);
        case "settings": {
          const id = heldId(vault);
          return id === null ? undefined : openVaultSettings(id);
        }
        case "members":
          return handlers.members(vault);
        case "start":
        case "stop": {
          const choice = startupChoice(vault);
          if (choice === null) return;
          return void (action === "start" ? addStartup(choice, vault.name) : removeStartup(choice, vault.name));
        }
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
      const canRenameTeamVault = myRole === "admin" && teamVaults.some((t) => t.id === vault.teamVaultId && t.team_id === teamId);
      const status = useStartupVaultStore.getState().status ?? (await useStartupVaultStore.getState().refresh().catch((err) => {
          console.warn("[vaults] could not read the startup vaults", err);
          return null;
        }));
      const choice = startupChoice(vault);
      const startsUp = status && choice ? opensAtStartup(status, choice.kind === "personal" ? { path: choice.path } : { teamVaultId: choice.teamVaultId }) : undefined;
      const items = vaultMenuItems(vault, { canRenameTeamVault, revealLabel: revealLabelFor(platformName()), opensAtStartup: startsUp });
      if (items.length === 0) return;
      const action = parseVaultMenuAction(await showContextMenu(x, y, items, { anchorRight }));
      if (action !== null) run(action, vault);
    },
    [myRole, teamId, teamVaults, run],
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
