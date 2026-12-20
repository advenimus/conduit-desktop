/**
 * A personal vault file moved (a rename here, or a move the sync engine followed): every setting
 * that names the file follows it, so the vault keeps its place in the list, its startup choice and
 * its trust.
 */

import type { AppSettings } from './settings.js';
import { withMovedRecentVault } from './recent-vaults.js';
import { withStartupPathMoved } from './startup-vault-core.js';
import { withTrustPathMoved } from './vault-trust-rules.js';

export function withVaultFileMoved(settings: AppSettings, from: string, to: string): AppSettings {
  const moved = withStartupPathMoved(withMovedRecentVault(settings, from, to), from, to);
  return { ...moved, trusted_vaults: withTrustPathMoved(moved.trusted_vaults, from, to) };
}
