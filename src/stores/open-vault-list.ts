/**
 * The renderer's list of open vaults, keyed by the main process's vault id (a personal vault's
 * sync lineage id, a team vault's id), and the one in front of the user. The single-vault fields
 * (isUnlocked, vaultType, teamVaultId, lockedReason) are derived from it.
 */

export type VaultKind = "personal" | "team";
export type VaultLockReason = "open_elsewhere" | "not_owner" | "update_required";

/** One entry of the main process's open-vault registry, as `open_vaults_list` reports it. */
export interface ReportedOpenVault {
  readonly id: string;
  readonly kind: VaultKind;
  readonly name: string | null;
  readonly teamId: string | null;
  readonly lockReason: VaultLockReason | null;
  /** A personal vault's file (absent from older main processes). */
  readonly path?: string | null;
  /** The name the approval questions and agent tools use (absent from older main processes). */
  readonly displayName?: string | null;
}

/** `open_vaults_list` and the `open-vaults:changed` push: every vault main holds open, and the one in front. */
export interface OpenVaultsReport {
  readonly vaults: readonly ReportedOpenVault[];
  readonly activeId: string | null;
}

export function isOpenVaultsReport(value: unknown): value is OpenVaultsReport {
  const v = value as { vaults?: unknown; activeId?: unknown } | null;
  return typeof v === "object" && v !== null && Array.isArray(v.vaults) && (v.activeId === null || typeof v.activeId === "string");
}

export interface OpenVaultView {
  readonly id: string;
  readonly kind: VaultKind;
  /** A team vault's name; null for personal vaults (their name is the file name). */
  readonly name: string | null;
  readonly teamId: string | null;
  /** A personal vault's file, once the main process reported it. */
  readonly path?: string | null;
  /** The main process's name for it, once reported. */
  readonly displayName?: string | null;
  /** Unlocked as the app shows it. */
  readonly unlocked: boolean;
  /** Soft lock: open on another device, owned by another account, or an update needed. */
  readonly lockedReason: VaultLockReason | null;
}

export interface OpenVaultsShape {
  /** In the order they were opened. */
  readonly openVaults: readonly OpenVaultView[];
  /** The vault today's single-vault screens show; null shows a locked personal vault. */
  readonly activeVaultId: string | null;
}

export interface SingleVaultFields {
  readonly isUnlocked: boolean;
  readonly vaultType: VaultKind;
  readonly teamVaultId: string | null;
  readonly lockedReason: VaultLockReason | null;
}

const SINGLE_VAULT_KEYS = ["isUnlocked", "vaultType", "teamVaultId", "lockedReason"] as const;

/** Stands in for a vault the main process has not reported yet (its id is not known). */
const UNREPORTED_PREFIX = "unreported:";

export function isUnreportedId(id: string): boolean {
  return id.startsWith(UNREPORTED_PREFIX);
}

export const EMPTY_OPEN_VAULTS: OpenVaultsShape = { openVaults: [], activeVaultId: null };

export function activeVault(shape: OpenVaultsShape): OpenVaultView | null {
  return shape.openVaults.find((v) => v.id === shape.activeVaultId) ?? null;
}

export function singleVaultFields(shape: OpenVaultsShape): SingleVaultFields {
  const active = activeVault(shape);
  if (active === null) return { isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: null };
  return {
    isUnlocked: active.unlocked,
    vaultType: active.kind,
    teamVaultId: active.kind === "team" && !isUnreportedId(active.id) ? active.id : null,
    lockedReason: active.lockedReason,
  };
}

function upsert(vaults: readonly OpenVaultView[], view: OpenVaultView): OpenVaultView[] {
  return vaults.some((v) => v.id === view.id) ? vaults.map((v) => (v.id === view.id ? view : v)) : [...vaults, view];
}

/** The vault in front of the user changes state (unlock, lock, soft lock). */
export function updateActive(shape: OpenVaultsShape, unlocked: boolean, lockedReason: VaultLockReason | null): OpenVaultsShape {
  return applySingleVaultWrite(shape, { isUnlocked: unlocked, lockedReason });
}

export function openTeam(shape: OpenVaultsShape, id: string): OpenVaultsShape {
  const known = shape.openVaults.find((v) => v.id === id);
  const view: OpenVaultView = { id, kind: "team", name: known?.name ?? null, teamId: known?.teamId ?? null, unlocked: true, lockedReason: null };
  return { openVaults: upsert(shape.openVaults, view), activeVaultId: id };
}

/** The open team vault closes; a locked personal vault is shown again. */
export function closeTeam(shape: OpenVaultsShape): OpenVaultsShape {
  const active = activeVault(shape);
  const openVaults = active?.kind === "team" ? shape.openVaults.filter((v) => v.id !== active.id) : shape.openVaults.filter((v) => v.kind !== "team");
  return { openVaults, activeVaultId: null };
}

/** Every vault the main process holds is open, unless it is soft-locked (its lock reason says why). */
function fromReport(r: ReportedOpenVault): OpenVaultView {
  return { id: r.id, kind: r.kind, name: r.name, teamId: r.teamId, path: r.path ?? null, displayName: r.displayName ?? null, unlocked: r.lockReason === null, lockedReason: r.lockReason };
}

/**
 * Follows the main process: every vault it holds open is listed as open (or soft-locked with its
 * reason), nothing else is, and the vault in front is the one it says.
 */
export function followReported(report: OpenVaultsReport): OpenVaultsShape {
  return { openVaults: report.vaults.map(fromReport), activeVaultId: report.activeId };
}

export function hasSingleVaultWrite(partial: object): boolean {
  return SINGLE_VAULT_KEYS.some((k) => k in partial);
}

/**
 * A write of the single-vault fields, as older code makes it, applied to the vault in front of
 * the user: the personal vault (the one listed, or one not reported yet) or the named team vault.
 */
export function applySingleVaultWrite(shape: OpenVaultsShape, write: Partial<SingleVaultFields>): OpenVaultsShape {
  const now = singleVaultFields(shape);
  const active = activeVault(shape);
  const kind = write.vaultType ?? now.vaultType;
  const unlocked = write.isUnlocked ?? now.isUnlocked;
  const lockedReason = "lockedReason" in write ? write.lockedReason ?? null : now.lockedReason;

  let target: OpenVaultView | null;
  if (kind === "team") {
    const teamId = "teamVaultId" in write ? write.teamVaultId ?? null : now.teamVaultId;
    const id = teamId ?? (active?.kind === "team" ? active.id : `${UNREPORTED_PREFIX}team`);
    target = shape.openVaults.find((v) => v.id === id) ?? { id, kind, name: null, teamId: null, unlocked, lockedReason };
  } else {
    if (active?.kind !== "personal" && !unlocked && lockedReason === null) return { openVaults: shape.openVaults, activeVaultId: null };
    target = active?.kind === "personal" ? active : shape.openVaults.find((v) => v.kind === "personal") ?? null;
    target ??={ id: `${UNREPORTED_PREFIX}personal`, kind, name: null, teamId: null, unlocked, lockedReason };
  }
  return { openVaults: upsert(shape.openVaults, { ...target, unlocked, lockedReason }), activeVaultId: target.id };
}
