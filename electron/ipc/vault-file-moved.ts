/**
 * A personal vault file moved (a rename here, or a move the sync engine followed): every setting
 * that names the file follows it, so the vault keeps its place in the list, its startup choice and
 * its trust.
 */

import { endKeptTrust, readSettings, writeSettings, type AppSettings } from './settings.js';
import { withMovedRecentVault } from './recent-vaults.js';
import { withStartupPathMoved } from './startup-vault-core.js';
import { withTrustPathMoved } from './vault-trust-rules.js';

function withVaultFileMoved(settings: AppSettings, from: string, to: string): AppSettings {
  const moved = withStartupPathMoved(withMovedRecentVault(settings, from, to), from, to);
  return { ...moved, trusted_vaults: withTrustPathMoved(moved.trusted_vaults, from, to) };
}

/**
 * `also`: other settings the move changes, written with it. Trust kept for a start whose key opens ends:
 * its record would name the old file, where nothing that ends the vault's trust later finds it.
 */
export function recordVaultFileMoved(from: string, to: string, also: Partial<AppSettings> = {}): void {
  endKeptTrust((r) => r.path === from);
  writeSettings({ ...withVaultFileMoved(readSettings(), from, to), ...also });
}
