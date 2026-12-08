/**
 * The start unlock prompt in main: which trusted vaults it lists, one Touch ID (Windows Hello on
 * Windows) prompt for those with an entry, a password for the rest. The rules live in
 * start-unlock-rules.ts.
 */

import fs from 'node:fs';
import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { getBiometricService, vaultLineageToKey } from '../services/vault/biometric.js';
import { biometricName } from '../services/vault/biometric-gate.js';
import { isSupersededBiometric } from './biometric.js';
import { removeBiometricForPath } from './biometric-lineage.js';
import { trustedVaults } from './vault-trust.js';
import { openPersonalAndFinish } from './vault-unlock.js';
import { lockPersonalVaultOf } from './vault-lock-flow.js';
import { StartUnlock, type StartUnlockDeps, type StartUnlockResult } from './start-unlock-rules.js';

const BIOMETRIC_REASON = 'Unlock your trusted Conduit vaults';
const LOG = '[start-unlock]';

function record(args: unknown): Readonly<Record<string, unknown>> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

export function startUnlockDeps(state: AppState): StartUnlockDeps {
  const biometric = getBiometricService();
  return {
    biometricName: biometricName(process.platform),
    records: trustedVaults,
    fileExists: (p) => fs.existsSync(p),
    lineageAt: (p) => state.appSync.lineageForPath(p),
    isOpen: (id) => state.appSync.heldVaults().some((h) => h.lineageId === id && h.vault.isUnlocked()),
    // Only the vault's own lineage-keyed entry: a path-keyed one moved to it when the vault was last opened.
    hasTouchId: (id) => biometric.isEnabledForVault(vaultLineageToKey(id)),
    readTouchIdPasswords: async (ids) => {
      const keys = new Map(ids.map((id) => [id, vaultLineageToKey(id)]));
      const byKey = await biometric.retrievePasswords([...keys.values()], BIOMETRIC_REASON);
      const out = new Map<string, string>();
      for (const [id, key] of keys) {
        const password = byKey.get(key);
        if (password !== undefined) out.set(id, password);
      }
      return out;
    },
    open: async ({ path, password, how }) => {
      const source = how === 'touch-id' ? ('biometric_unlock' as const) : ('vault_unlock' as const);
      const outcome = await openPersonalAndFinish(state, { path, password, source }, async (err) => {
        if (how === 'touch-id' && isSupersededBiometric(err)) await removeBiometricForPath(state, path);
      });
      return outcome.lineageId;
    },
    lock: async (id) => {
      await lockPersonalVaultOf(state, id);
    },
  };
}

function logResults(how: string, results: readonly StartUnlockResult[]): void {
  console.info(`${LOG} unlocked with ${how}`, { opened: results.filter((r) => r.opened).length, failed: results.filter((r) => !r.opened).length });
}

export function registerStartUnlockHandlers(): void {
  const state = AppState.getInstance();
  const start = new StartUnlock(startUnlockDeps(state));
  ipcMain.handle('start_unlock_begin', async () => {
    const listed = await start.begin();
    if (listed !== null) console.info(`${LOG} asking`, { vaults: listed.length });
    return listed;
  });
  ipcMain.handle('start_unlock_vaults', () => start.vaults());
  ipcMain.handle('start_unlock_touch_id', async () => {
    const results = await start.withTouchId();
    logResults(biometricName(process.platform), results);
    return { results, vaults: start.vaults() };
  });
  ipcMain.handle('start_unlock_password', async (_e, args) => {
    const a = record(args);
    const result = await start.withPassword(a.vaultId, a.password);
    logResults('a password', [result]);
    return { results: [result], vaults: start.vaults() };
  });
  ipcMain.handle('start_unlock_end', () => {
    start.end();
  });
}
