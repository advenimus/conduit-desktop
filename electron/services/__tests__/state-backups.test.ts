// @vitest-environment node
/**
 * AppState keeps backups per open personal vault: its cloudSync, localBackup, vaultWatcher and
 * currentMasterPassword are the selected vault's, and the window is shown the selected vault's
 * backup state.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { AppState } = await import('../state.js');

type Vault = ReturnType<typeof AppState.getInstance>['vault'];
const fakeVault = (name: string) => ({ name, isUnlocked: () => true, lock: () => undefined, getFilePath: () => `/vaults/${name}.conduit` }) as unknown as Vault;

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
  const before = state.vault;
  return { state, a, b, sent, restore: () => void (state.vault = before) };
}

afterEach(() => {
  AppState.getInstance().stopBackupsOf(AppState.getInstance().vault);
  vi.restoreAllMocks();
});

describe('backups per open vault in AppState', () => {
  it('each open vault has its own backup services and master password; the fields are the selected vault\'s', () => {
    const { state, a, b, restore } = withTwoOpenVaults();
    try {
      state.vault = a;
      const cloudA = state.cloudSync;
      state.currentMasterPassword = 'pw-a';
      state.vault = b;
      expect(state.cloudSync).not.toBe(cloudA);
      expect(state.currentMasterPassword).toBeNull();
      state.currentMasterPassword = 'pw-b';
      state.vault = a;
      expect(state.cloudSync).toBe(cloudA);
      expect(state.currentMasterPassword).toBe('pw-a');
    } finally {
      state.stopBackupsOf(a);
      state.stopBackupsOf(b);
      restore();
    }
  });

  it('stopping vault A\'s backups leaves vault B\'s password and services', () => {
    const { state, a, b, restore } = withTwoOpenVaults();
    try {
      state.vault = b;
      state.currentMasterPassword = 'pw-b';
      const cloudB = state.cloudSync;
      state.vault = a;
      state.currentMasterPassword = 'pw-a';
      state.stopBackupsOf(a);
      expect(state.currentMasterPassword).toBeNull();
      state.vault = b;
      expect(state.cloudSync).toBe(cloudB);
      expect(state.currentMasterPassword).toBe('pw-b');
    } finally {
      state.stopBackupsOf(b);
      restore();
    }
  });

  it('the window hears only the selected vault\'s backup state', () => {
    const { state, a, b, sent, restore } = withTwoOpenVaults();
    try {
      state.vault = a;
      const cloudA = state.cloudSync;
      state.vault = b;
      sent.length = 0;
      cloudA.disable();
      expect(sent).toEqual([]);
      state.cloudSync.disable();
      expect(sent.map(([c]) => c)).toEqual(['cloud-sync:state-changed']);
    } finally {
      state.stopBackupsOf(a);
      state.stopBackupsOf(b);
      restore();
    }
  });

  it('bringing another open vault to front shows that vault\'s backup state', () => {
    const { state, a, b, sent, restore } = withTwoOpenVaults();
    try {
      state.vault = b;
      state.openVaults.open({ id: 'lineage-A', kind: 'personal', vault: a });
      sent.length = 0;
      state.selectOpenVault('lineage-A');
      expect(state.vault).toBe(a);
      expect(sent.map(([c]) => c)).toEqual(expect.arrayContaining(['cloud-sync:state-changed', 'local-backup:state-changed']));
    } finally {
      state.openVaults.close('lineage-A');
      state.stopBackupsOf(a);
      state.stopBackupsOf(b);
      restore();
    }
  });
});
