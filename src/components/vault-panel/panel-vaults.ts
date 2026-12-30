/**
 * The Vaults panel's sections: every open vault and the vaults the user can unlock from here (recent
 * vault files and team vaults that are not open, greyed as locked), personal vaults first, then team
 * vaults, each by name. A vault keeps its place when it locks, unlocks or reopens.
 */

import { isUnreportedId, type OpenVaultView, type VaultKind, type VaultLockReason } from "../../stores/open-vault-list";

/** How many recent files the panel lists as locked, the same as the vault menu and the hub. */
const RECENT_LOCKED_LIMIT = 5;
const PERSONAL_FALLBACK_NAME = "Vault";
const TEAM_FALLBACK_NAME = "Team vault";

/** open: unlocked here; unavailable: held open but soft-locked (another device, owner, update); locked: not open. */
export type PanelVaultState = "open" | "unavailable" | "locked";

export interface PanelVault {
  /** Stable React key and storage key for the section. */
  readonly key: string;
  /** The open vault's id, for every call that names it; null for a locked vault. */
  readonly vaultId: string | null;
  readonly kind: VaultKind;
  readonly name: string;
  /** A personal vault's file. */
  readonly path: string | null;
  /** A team vault's id, open or not. */
  readonly teamVaultId: string | null;
  readonly state: PanelVaultState;
  readonly lockedReason: VaultLockReason | null;
  /** The vault today's single-vault screens show. */
  readonly front: boolean;
}

export interface PanelVaultsInput {
  readonly openVaults: readonly OpenVaultView[];
  readonly activeVaultId: string | null;
  readonly recentVaults: readonly string[];
  readonly teamVaults: readonly { readonly id: string; readonly name: string }[];
  /** Team vaults the user removed from the panel on this computer: not listed while locked. */
  readonly hiddenTeamVaults?: readonly string[];
  /** The personal vault file on screen, for a vault the main process has not reported yet. */
  readonly currentVaultPath?: string | null;
}

/** A vault file's name as the main process gives it: the base name without ".conduit". */
export function vaultFileName(filePath: string): string {
  return filePath.replace(/.*[/\\]/, "").replace(/\.conduit$/, "") || PERSONAL_FALLBACK_NAME;
}

function personalPath(v: OpenVaultView, input: PanelVaultsInput): string | null {
  return v.path ?? (isUnreportedId(v.id) ? input.currentVaultPath ?? null : null);
}

/** A team vault the main process has not named yet goes by the team's own list. */
function teamName(v: OpenVaultView, input: PanelVaultsInput): string {
  return v.name || input.teamVaults.find((t) => t.id === v.id)?.name || TEAM_FALLBACK_NAME;
}

function openSection(v: OpenVaultView, input: PanelVaultsInput): PanelVault {
  const team = v.kind === "team";
  const path = team ? null : personalPath(v, input);
  const fallback = team ? teamName(v, input) : path ? vaultFileName(path) : PERSONAL_FALLBACK_NAME;
  return {
    key: v.id,
    vaultId: v.id,
    kind: v.kind,
    name: v.displayName || fallback,
    path,
    teamVaultId: team ? v.id : null,
    state: v.unlocked ? "open" : "unavailable",
    lockedReason: v.lockedReason,
    front: v.id === input.activeVaultId,
  };
}

function lockedSection(kind: VaultKind, key: string, name: string, path: string | null, teamVaultId: string | null): PanelVault {
  return { key, vaultId: null, kind, name, path, teamVaultId, state: "locked", lockedReason: null, front: false };
}

export function panelVaults(input: PanelVaultsInput): PanelVault[] {
  const open = input.openVaults.map((v) => openSection(v, input));
  const openPaths = new Set<string | null>(open.map((s) => s.path));
  const openTeams = new Set<string | null>(open.map((s) => s.teamVaultId));
  const hidden = new Set(input.hiddenTeamVaults ?? []);
  const lockedFiles = [...new Set(input.recentVaults)]
    .filter((p) => !openPaths.has(p))
    .slice(0, RECENT_LOCKED_LIMIT)
    .map((p) => lockedSection("personal", `file:${p}`, vaultFileName(p), p, null));
  const lockedTeams = input.teamVaults
    .filter((t) => !openTeams.has(t.id) && !hidden.has(t.id))
    .map((t) => lockedSection("team", `team:${t.id}`, t.name || TEAM_FALLBACK_NAME, null, t.id));
  return [...open, ...lockedFiles, ...lockedTeams].sort(byPlace);
}

const KIND_ORDER: Readonly<Record<VaultKind, number>> = { personal: 0, team: 1 };
const byName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** Not the order opened: that changes each time a vault is locked and unlocked again. */
function byPlace(a: PanelVault, b: PanelVault): number {
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byName.compare(a.name, b.name) || a.key.localeCompare(b.key);
}
