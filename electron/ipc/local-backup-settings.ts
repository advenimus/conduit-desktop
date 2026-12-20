/**
 * Local backup settings per personal vault, keyed by the vault's open-vault id (its lineage id).
 * Builds before this one kept one computer-wide on/off, folder and retention; the first read
 * without `local_backups` turns that into `local_backup_legacy`, which each vault that was backing
 * up adopts at its next unlock. The old keys stay in the file, unread, so an older build opened on
 * the same computer behaves as it did.
 */

import path from 'node:path';
import { parseStartupVaults } from './startup-plan.js';

export const DEFAULT_RETENTION_DAYS = 30;

export interface VaultLocalBackup {
  readonly enabled: boolean;
  readonly path: string | null;
  readonly retention_days: number;
}

/** The computer-wide setting of older builds, for the vaults that were backing up under it. */
export interface LegacyLocalBackup {
  readonly path: string;
  readonly retention_days: number;
  /** The vault files this computer knew when the setting moved to each vault. */
  readonly vault_files: readonly string[];
}

export interface LocalBackupSettings {
  readonly local_backups?: Readonly<Record<string, VaultLocalBackup>>;
  readonly local_backup_legacy?: LegacyLocalBackup | null;
}

export const LOCAL_BACKUP_OFF: VaultLocalBackup = Object.freeze({ enabled: false, path: null, retention_days: DEFAULT_RETENTION_DAYS });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function retentionOf(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : DEFAULT_RETENTION_DAYS;
}

function parseVaultBackup(v: unknown): VaultLocalBackup | null {
  if (!isRecord(v) || typeof v.enabled !== 'boolean') return null;
  const folder = typeof v.path === 'string' && v.path !== '' ? v.path : null;
  return { enabled: v.enabled && folder !== null, path: folder, retention_days: retentionOf(v.retention_days) };
}

export function parseVaultBackups(raw: unknown): Record<string, VaultLocalBackup> {
  if (!isRecord(raw)) return {};
  const out: Record<string, VaultLocalBackup> = {};
  for (const [id, value] of Object.entries(raw)) {
    const parsed = id !== '' ? parseVaultBackup(value) : null;
    if (parsed !== null) out[id] = parsed;
  }
  return out;
}

export function parseLegacy(raw: unknown): LegacyLocalBackup | null {
  if (!isRecord(raw) || typeof raw.path !== 'string' || raw.path === '') return null;
  const files = Array.isArray(raw.vault_files) ? raw.vault_files.filter((f): f is string => typeof f === 'string' && f !== '') : [];
  return { path: raw.path, retention_days: retentionOf(raw.retention_days), vault_files: files };
}

function startupFiles(raw: unknown): string[] {
  return (parseStartupVaults(raw) ?? []).flatMap((item) => (item.kind === 'personal' ? [item.path] : []));
}

/**
 * The per-vault keys from a settings file as stored. A file from before them gets the legacy value
 * (backup was on with a folder) or nothing; `migrated` says the file should be written once.
 */
export function readLocalBackupSettings(raw: Record<string, unknown>): { readonly value: Required<LocalBackupSettings>; readonly migrated: boolean } {
  if (raw.local_backups !== undefined) {
    return { value: { local_backups: parseVaultBackups(raw.local_backups), local_backup_legacy: parseLegacy(raw.local_backup_legacy) }, migrated: false };
  }
  const folder = typeof raw.local_backup_path === 'string' && raw.local_backup_path !== '' ? raw.local_backup_path : null;
  if (raw.local_backup_enabled !== true || folder === null) return { value: { local_backups: {}, local_backup_legacy: null }, migrated: true };
  const known = [
    ...(Array.isArray(raw.recent_vaults) ? raw.recent_vaults : []),
    raw.last_vault_path,
    ...startupFiles(raw.startup_vault),
  ].filter((f): f is string => typeof f === 'string' && f !== '');
  const legacy: LegacyLocalBackup = { path: folder, retention_days: retentionOf(raw.local_backup_retention_days), vault_files: [...new Set(known)] };
  return { value: { local_backups: {}, local_backup_legacy: legacy }, migrated: true };
}

export interface AdoptFacts {
  /** The vault's file now. */
  readonly file: string;
  /** The legacy folder already holds backups of this vault. */
  hasBackupsIn(folder: string): boolean;
}

function sameFile(a: string, b: string): boolean {
  return path.resolve(a) === path.resolve(b);
}

/**
 * The backup setting of one vault. A vault with no record of its own adopts the old computer-wide
 * setting when it was backing up under it: its file was known then, or the old folder holds its
 * backups. `adopted` is the record to store; null when nothing is to be written.
 */
export function vaultBackupOf(
  settings: LocalBackupSettings,
  vaultId: string,
  facts: AdoptFacts,
): { readonly backup: VaultLocalBackup; readonly adopted: VaultLocalBackup | null } {
  const own = settings.local_backups?.[vaultId];
  if (own !== undefined) return { backup: own, adopted: null };
  const legacy = settings.local_backup_legacy ?? null;
  if (legacy === null) return { backup: LOCAL_BACKUP_OFF, adopted: null };
  const hadIt = legacy.vault_files.some((f) => sameFile(f, facts.file)) || facts.hasBackupsIn(legacy.path);
  if (!hadIt) return { backup: LOCAL_BACKUP_OFF, adopted: null };
  const adopted: VaultLocalBackup = { enabled: true, path: legacy.path, retention_days: legacy.retention_days };
  return { backup: adopted, adopted };
}

/** The settings with one vault's record changed; every other vault's record stays as it was. */
export function withVaultBackup<T extends LocalBackupSettings>(settings: T, vaultId: string, change: Partial<VaultLocalBackup>): T {
  const before = settings.local_backups?.[vaultId] ?? LOCAL_BACKUP_OFF;
  const next = { ...before, ...change };
  return { ...settings, local_backups: { ...(settings.local_backups ?? {}), [vaultId]: next } };
}
