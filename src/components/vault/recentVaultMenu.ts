/**
 * The recent-vault and team-vault context menus of the vault menu (docs/AUTO_UNLOCK.md 2.6), and the
 * startup changes the Vaults panel's row menu shares with them. A change that would forget a saved unlock asks first through the
 * store's confirm slot, which StartupConfirmHost renders.
 */

import type React from "react";
import { showContextMenu, type PopupMenuItem } from "../../utils/contextMenu";
import { opensAtStartup, savedPathsOf, useStartupVaultStore, type StartupStatus, type StartupVaultChoice } from "../../stores/startupVaultStore";
import { useVaultStore } from "../../stores/vaultStore";
import type { TeamVaultSummary } from "../../stores/teamStore";
import { errorText } from "../../lib/errorText";
import { turnOffAutoUnlock } from "../../lib/startup-vault";
import { toastStartupCleared, toastStartupSet, vaultName } from "../../lib/startup-vault-copy";
import { toast } from "../common/Toast";

const SEPARATOR: PopupMenuItem = { id: "sep", label: "", type: "separator" };

async function currentStatus(): Promise<StartupStatus | null> {
  return useStartupVaultStore.getState().status ?? (await useStartupVaultStore.getState().refresh());
}

/** "Open at startup": this vault opens at start too; the others keep opening, each with its own saved unlock. */
export async function addStartup(choice: StartupVaultChoice, name: string): Promise<void> {
  try {
    await useStartupVaultStore.getState().addStartup(choice);
    toastStartupSet(name);
  } catch (err) {
    toast.error("Couldn't change the startup vaults", errorText(err, "Try again in Settings > General."));
  }
}

/** "Stop opening at startup": only this vault, and its saved unlock with it. */
export async function removeStartup(choice: StartupVaultChoice, name: string): Promise<void> {
  try {
    const { forgot } = await useStartupVaultStore.getState().removeStartup(choice);
    toastStartupCleared(name, forgot);
  } catch (err) {
    toast.error("Couldn't change the startup vaults", errorText(err, "Try again in Settings > General."));
  }
}

export async function openRecentVaultMenu(e: React.MouseEvent, vaultPath: string): Promise<void> {
  e.preventDefault();
  e.stopPropagation();
  const status = await currentStatus();
  const isStartup = opensAtStartup(status, { path: vaultPath });
  const saved = savedPathsOf(status).includes(vaultPath);
  const name = vaultName(vaultPath);
  const selected = await showContextMenu(e.clientX, e.clientY, [
    isStartup ? { id: "stop", label: "Stop opening at startup", icon: "ban" } : { id: "start", label: "Open at startup", icon: "playerPlay" },
    ...(saved ? [{ id: "off", label: "Turn off automatic unlock", icon: "lock" } as PopupMenuItem] : []),
    SEPARATOR,
    { id: "remove", label: "Remove from recents", icon: "close" },
    { ...SEPARATOR, id: "sep2" },
    { id: "copy", label: "Copy path", icon: "copy" },
  ]);
  if (selected === "start") await addStartup({ kind: "personal", path: vaultPath }, name);
  else if (selected === "stop") await removeStartup({ kind: "personal", path: vaultPath }, name);
  else if (selected === "off") await turnOffAutoUnlock(name, vaultPath);
  else if (selected === "remove") {
    await useVaultStore.getState().removeRecentVault(vaultPath);
    await useStartupVaultStore.getState().refresh();
    if (isStartup) toastStartupCleared(name, saved);
  } else if (selected === "copy") {
    await navigator.clipboard.writeText(vaultPath);
  }
}

export async function openTeamVaultMenu(e: React.MouseEvent, vault: TeamVaultSummary): Promise<void> {
  e.preventDefault();
  e.stopPropagation();
  const status = await currentStatus();
  const isStartup = opensAtStartup(status, { teamVaultId: vault.id });
  const selected = await showContextMenu(e.clientX, e.clientY, [
    isStartup ? { id: "stop", label: "Stop opening at startup", icon: "ban" } : { id: "start", label: "Open at startup", icon: "playerPlay" },
  ]);
  if (selected === "start") await addStartup({ kind: "team", teamVaultId: vault.id }, vault.name);
  else if (selected === "stop") await removeStartup({ kind: "team", teamVaultId: vault.id }, vault.name);
}
