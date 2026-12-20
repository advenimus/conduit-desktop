/**
 * The menu of one vault row in the Vaults panel (right-click or the "..." button): which items a
 * row gets, by what it is. Every item acts on the vault of the row, never on the vault in front.
 */

import { isUnreportedId } from "../../stores/open-vault-list";
import type { PopupMenuItem } from "../../utils/contextMenu";
import type { PanelVault } from "./panel-vaults";

export type VaultMenuAction =
  | "unlock"
  | "lock"
  | "rename"
  | "change-password"
  | "settings"
  | "members"
  | "start"
  | "stop"
  | "reveal"
  | "close"
  | "remove";

const ACTIONS: ReadonlySet<string> = new Set<VaultMenuAction>(["unlock", "lock", "rename", "change-password", "settings", "members", "start", "stop", "reveal", "close", "remove"]);

export function parseVaultMenuAction(id: string | null): VaultMenuAction | null {
  return id !== null && ACTIONS.has(id) ? (id as VaultMenuAction) : null;
}

export interface VaultMenuContext {
  /** The person may rename this team vault (a team admin, or its admin while it is in front). */
  readonly canRenameTeamVault: boolean;
  /** The words for "show the file in the system's file manager". */
  readonly revealLabel: string;
  /** The vault opens when Conduit starts; undefined while the startup list is not known. */
  readonly opensAtStartup?: boolean;
}

/** The vault is held by the main process under an id Conduit can name. */
function isHeld(vault: PanelVault): boolean {
  return vault.vaultId !== null && !isUnreportedId(vault.vaultId);
}

export function revealLabelFor(platform: string): string {
  const upper = platform.toUpperCase();
  if (upper.includes("MAC")) return "Show in Finder";
  if (upper.includes("WIN")) return "Show in File Explorer";
  return "Show in file manager";
}

export function vaultMenuItems(vault: PanelVault, ctx: VaultMenuContext): PopupMenuItem[] {
  const held = isHeld(vault);
  const usable = vault.state === "open" && held;
  const groups: PopupMenuItem[][] = [];

  const first: PopupMenuItem[] = [];
  if (vault.state === "locked") first.push({ id: "unlock", label: "Unlock", icon: "lockOpen" });
  else if (held) first.push({ id: "lock", label: "Lock", icon: "lock" });
  groups.push(first);

  const manage: PopupMenuItem[] = [];
  if (usable && vault.kind === "personal" && vault.path) manage.push({ id: "rename", label: "Rename...", icon: "pencil" });
  if (usable && vault.kind === "team" && ctx.canRenameTeamVault) manage.push({ id: "rename", label: "Rename...", icon: "pencil" });
  if (usable && vault.kind === "personal") manage.push({ id: "change-password", label: "Change password...", icon: "key" });
  if (usable) manage.push({ id: "settings", label: "Vault settings...", icon: "settings" });
  if (usable && vault.kind === "team") manage.push({ id: "members", label: "Members and access...", icon: "users" });
  if (vault.kind === "personal" && vault.path) manage.push({ id: "reveal", label: ctx.revealLabel, icon: "folderOpen" });
  groups.push(manage);

  const start: PopupMenuItem[] = [];
  const startable = (vault.kind === "personal" && vault.path !== null) || (vault.kind === "team" && vault.teamVaultId !== null);
  if (startable && ctx.opensAtStartup !== undefined) {
    start.push(ctx.opensAtStartup ? { id: "stop", label: "Stop opening at startup", icon: "ban" } : { id: "start", label: "Open at startup", icon: "playerPlay" });
  }
  groups.push(start);

  const leave: PopupMenuItem[] = [];
  if (held) leave.push({ id: "close", label: "Close vault", icon: "logout" });
  if (vault.state === "locked" || held) leave.push({ id: "remove", label: "Remove from list...", icon: "trash", variant: "danger" });
  groups.push(leave);

  const items: PopupMenuItem[] = [];
  for (const group of groups.filter((g) => g.length > 0)) {
    if (items.length > 0) items.push({ id: `sep${items.length}`, label: "", type: "separator" });
    items.push(...group);
  }
  return items;
}
