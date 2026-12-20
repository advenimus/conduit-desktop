// @vitest-environment node
/**
 * AppState keeps backups per open personal vault, each found by naming its vault, and the window
 * is shown the backup state of the personal vault in front only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConduitVault } from '../vault/vault.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { AppState } = await import('../state.js');

const fakeVault = (name: string) => ({ name, isUnlocked: () => true, lock: () => undefined, getFilePath: () => `/vaults/${name}.conduit` }) as unknown as ConduitVault;

function withTwoOpenVaults() {
  const state = AppState.getInstance();
  const a = fakeVault('A');
  const b = fakeVault('B');
  vi.spyOn(state.appSync, 'heldVaults').mockReturnValue([
    { lineageId: 'lineage-A', vault: a, path: '/vaults/A.conduit' },
    { lineageId: 'lineage-B', vault: b, path: '/vaults/B.conduit' },
  ] as never);
  const sent: [string, unknown][] = [];
  const win = { on: () => undefined, isDestroyed: () => false, webContents: { send: (c: string, p: unknown) => void sent.push([c, p]) } };
  state.setMainWindow(win as never);
  state.openVaults.open({ id: 'lineage-A', kind: 'personal', vault: a });
  state.openVaults.open({ id: 'lineage-B', kind: 'personal', vault: b });
  const cleanup = () => {
    for (const id of ['lineage-A', 'lineage-B']) state.openVaults.close(id);
    state.stopBackupsOf(a);
    state.stopBackupsOf(b);
  };
  return { state, a, b, sent, cleanup };
}

afterEach(() => vi.restoreAllMocks());

describe('backups per open vault in AppState', () => {
  it('each open vault has its own backup services and master password', () => {
    const { state, a, b, cleanup } = withTwoOpenVaults();
    try {
      state.backupSlotOf(a).currentMasterPassword = 'pw-a';
      expect(state.backupSlotOf(b).cloudSync).not.toBe(state.backupSlotOf(a).cloudSync);
      expect(state.backupSlotOf(b).currentMasterPassword).toBeNull();
      expect(state.backupSlotOf(a).currentMasterPassword).toBe('pw-a');
    } finally {
      cleanup();
    }
  });

  it('stopping vault A\'s backups leaves vault B\'s password and services', () => {
    const { state, a, b, cleanup } = withTwoOpenVaults();
    try {
      state.backupSlotOf(b).currentMasterPassword = 'pw-b';
      const cloudB = state.backupSlotOf(b).cloudSync;
      state.backupSlotOf(a).currentMasterPassword = 'pw-a';
      state.stopBackupsOf(a);
      expect(state.backupSlotOf(a).currentMasterPassword).toBeNull();
      expect(state.backupSlotOf(b).cloudSync).toBe(cloudB);
      expect(state.backupSlotOf(b).currentMasterPassword).toBe('pw-b');
    } finally {
      cleanup();
    }
  });

  it('the window hears only the backup state of the personal vault in front', () => {
    const { state, a, b, sent, cleanup } = withTwoOpenVaults();
    try {
      const cloudA = state.backupSlotOf(a).cloudSync;
      const cloudB = state.backupSlotOf(b).cloudSync;
      sent.length = 0;
      cloudA.disable();
      expect(sent).toEqual([]);
      cloudB.disable();
      expect(sent.map(([c]) => c)).toEqual(['cloud-sync:state-changed']);
    } finally {
      cleanup();
    }
  });

  it('bringing another open vault to front shows that vault\'s backup state', () => {
    const { state, sent, cleanup } = withTwoOpenVaults();
    try {
      sent.length = 0;
      state.selectOpenVault('lineage-A');
      expect(sent.map(([c]) => c)).toEqual(expect.arrayContaining(['cloud-sync:state-changed', 'local-backup:state-changed']));
    } finally {
      cleanup();
    }
  });
});
