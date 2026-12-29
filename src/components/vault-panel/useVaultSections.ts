import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEntryStore } from "../../stores/entryStore";
import { useTeamStore } from "../../stores/teamStore";
import { useVaultStore } from "../../stores/vaultStore";
import { confirmVaultLock } from "../../stores/lockWarningStore";
import { isUnreportedId } from "../../stores/open-vault-list";
import { openVaultFile } from "../vault/open-vault-file";
import { openTeamVault } from "../vault/open-team-vault";
import { toast } from "../common/Toast";
import { errorText } from "../../lib/errorText";
import { onUnlockDismissed } from "../../lib/unlockDismissed";
import { panelVaults, type PanelVault } from "./panel-vaults";

const COLLAPSED_KEY = "conduit:vault-sections-collapsed";

function readCollapsed(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(keys: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]));
  } catch {
    // Storage unavailable: sections open again after a restart.
  }
}

/** Brings one open vault to front; a second call for the same vault waits for the first. */
const activating = new Map<string, Promise<void>>();
export function bringToFront(vaultId: string): Promise<void> {
  if (useVaultStore.getState().activeVaultId === vaultId) return Promise.resolve();
  const running = activating.get(vaultId);
  if (running) return running;
  const done = useVaultStore.getState().activateVault(vaultId).finally(() => activating.delete(vaultId));
  activating.set(vaultId, done);
  return done;
}

/** Picking a file to open or create takes the vault in front away. When the person then calls it off, that vault comes back. */
export function useFrontComesBack(): void {
  const front = useVaultStore((s) => s.activeVaultId);
  const last = useRef(front);
  useEffect(() => {
    if (front !== null) last.current = front;
  }, [front]);
  useEffect(
    () =>
      onUnlockDismissed(() => {
        const { activeVaultId, openVaults } = useVaultStore.getState();
        const before = openVaults.find((v) => v.id === last.current && v.unlocked);
        if (activeVaultId === null && before && !isUnreportedId(before.id)) void bringToFront(before.id);
      }),
    [],
  );
}

/** A team vault's Vault settings: they show the vault in front, so this vault comes to front first. */
export async function openTeamVaultSettings(vaultId: string): Promise<void> {
  try {
    await bringToFront(vaultId);
  } catch (err) {
    toast.error("Could not open vault settings", errorText(err, "Try again."));
    return;
  }
  document.dispatchEvent(new CustomEvent("conduit:vault-settings", { detail: { tab: "members" } }));
}

/** The key a vault's open folders are kept under, as the tree kept them before. */
export function expandKeyOf(vault: PanelVault): string | null {
  if (vault.kind === "team") return vault.teamVaultId ? `team::${vault.teamVaultId}` : null;
  return vault.path ? `personal::${vault.path}` : null;
}

export async function lockSection(vault: PanelVault): Promise<void> {
  if (vault.vaultId === null || isUnreportedId(vault.vaultId)) return;
  if (!(await confirmVaultLock(vault.vaultId, vault.name))) return;
  try {
    await useVaultStore.getState().lockOneVault(vault.vaultId);
  } catch (err) {
    toast.error(`Could not lock ${vault.name}`, errorText(err, "Try again."));
  }
}

/** Personal vaults ask for their password or Touch ID; team vaults for the device's team key. */
export async function unlockSection(vault: Pick<PanelVault, "kind" | "name" | "path" | "teamVaultId">): Promise<void> {
  if (vault.kind === "team" && vault.teamVaultId) await openTeamVault({ id: vault.teamVaultId, name: vault.name });
  else if (vault.path) await openVaultFile(vault.path);
}

export function useVaultSections() {
  const { openVaults, activeVaultId, recentVaults, hiddenTeamVaults, currentVaultPath } = useVaultStore(
    useShallow((s) => ({ openVaults: s.openVaults, activeVaultId: s.activeVaultId, recentVaults: s.recentVaults, hiddenTeamVaults: s.hiddenTeamVaults, currentVaultPath: s.currentVaultPath })),
  );
  const teamVaults = useTeamStore((s) => s.teamVaults);
  const sections = useMemo(
    () => panelVaults({ openVaults, activeVaultId, recentVaults, hiddenTeamVaults, teamVaults, currentVaultPath }),
    [openVaults, activeVaultId, recentVaults, hiddenTeamVaults, teamVaults, currentVaultPath],
  );

  // Every open vault's lists load once it opens, unlocks or closes.
  const readable = openVaults.filter((v) => v.unlocked).map((v) => v.id).join("\n");
  useEffect(() => {
    if (readable) void useEntryStore.getState().loadAll();
  }, [readable]);

  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeCollapsed(next);
      return next;
    });
  }, []);

  return { sections, collapsed, toggle };
}
