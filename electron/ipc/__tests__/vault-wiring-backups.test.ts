// @vitest-environment node
/**
 * Wiring each vault's backups at unlock: a vault's backups keep reading that vault (its own
 * working copy snapshot, its own file), and its file watcher reloads that vault, whichever
 * vault is selected later.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

const watchers: { path: string; onChange: () => void; started: boolean }[] = [];
vi.mock('../../services/vault/network-watcher.js', () => ({
  NetworkVaultWatcher: class {
    path: string;
    onChange: () => void;
    started = false;
    constructor(p: string, onChange: () => void) {
      this.path = p;
      this.onChange = onChange;
      watchers.push(this as never);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.started = false;
    }
    setWriteLock() {}
  },
}));
vi.mock('../settings.js', () => ({
  readSettings: () => ({ local_backup_enabled: true, local_backup_path: '/backups', local_backup_retention_days: 30 }),
  updateRecentVaults: () => undefined,
  updateLastVaultContext: () => undefined,
}));
vi.mock('../biometric-lineage.js', () => ({ migrateBiometricKey: () => undefined }));

const { wireBackupServices } = await import('../vault-wiring.js');

type Configured = { vaultId?: string | null; vaultPath: string; snapshot?: ((t: string) => Promise<void>) | null };

function vaultNamed(name: string) {
  const reloads: string[] = [];
  let onMutation: ((m: unknown) => void) | null = null;
  return {
    name,
    reloads,
    mutate: () => onMutation?.({}),
    getVaultId: () => `vault-id-${name}`,
    isCloudSyncEnabled: () => true,
    setOnMutation: (cb: ((m: unknown) => void) | null) => void (onMutation = cb),
    reloadFromDisk: () => void reloads.push(name),
    getFilePath: () => `/vaults/${name}.conduit`,
  };
}

function services(name: string, log: string[]) {
  const configured: { local: Configured | null; cloud: Configured | null } = { local: null, cloud: null };
  return {
    configured,
    localBackup: {
      configure: (o: Configured) => void (configured.local = o),
      getState: () => ({ enabled: configured.local !== null }),
      notifyMutation: () => void log.push(`${name}.local.mutation`),
    },
    cloudSync: {
      configure: (o: Configured) => void (configured.cloud = o),
      getState: () => ({ enabled: configured.cloud !== null }),
      notifyMutation: () => void log.push(`${name}.cloud.mutation`),
      disable: () => undefined,
    },
  };
}

function fakeState(opts: { engine: boolean }) {
  const log: string[] = [];
  const a = vaultNamed('A');
  const b = vaultNamed('B');
  const slots = new Map<unknown, ReturnType<typeof services> & { vaultWatcher: unknown; currentMasterPassword: string | null }>([
    [a, { ...services('A', log), vaultWatcher: null, currentMasterPassword: null }],
    [b, { ...services('B', log), vaultWatcher: null, currentMasterPassword: null }],
  ]);
  const lineage = new Map<unknown, string>([[a, 'lineage-A'], [b, 'lineage-B']]);
  const state = {
    log,
    a,
    b,
    slots,
    vault: a as ReturnType<typeof vaultNamed>,
    get currentVaultPath() {
      return state.vault.getFilePath();
    },
    get cloudSync() {
      return slots.get(state.vault)!.cloudSync;
    },
    get localBackup() {
      return slots.get(state.vault)!.localBackup;
    },
    get vaultWatcher() {
      return slots.get(state.vault)!.vaultWatcher;
    },
    set vaultWatcher(w: unknown) {
      slots.get(state.vault)!.vaultWatcher = w;
    },
    get currentMasterPassword() {
      return slots.get(state.vault)!.currentMasterPassword;
    },
    set currentMasterPassword(p: string | null) {
      slots.get(state.vault)!.currentMasterPassword = p;
    },
    authService: { getAuthState: () => ({ isAuthenticated: true, user: { id: 'user-1' }, profile: { tier: { features: { cloud_sync_enabled: true } } } }) },
    getMainWindow: () => null,
    appSync: {
      isEngineManaged: () => opts.engine,
      currentLineageId: () => lineage.get(state.vault) ?? null,
      snapshotForBackup: vi.fn(async (_target: string, _lineageId?: string) => undefined),
    },
  };
  return state;
}

beforeEach(() => {
  silenceConsole();
  watchers.length = 0;
});

afterEach(() => vi.useRealTimers());

describe('each vault\'s backups read that vault', () => {
  it('a synced vault\'s backups snapshot its own working copy after another vault is selected', async () => {
    const s = fakeState({ engine: true });
    wireBackupServices(s as never, 'pw-a');
    s.vault = s.b;
    wireBackupServices(s as never, 'pw-b');
    const backupOfA = s.slots.get(s.a)!.configured.local!;
    expect(backupOfA.vaultId).toBe('vault-id-A');
    await backupOfA.snapshot!('/tmp/target');
    expect(s.appSync.snapshotForBackup).toHaveBeenCalledWith('/tmp/target', 'lineage-A');
    expect(s.slots.get(s.a)!.currentMasterPassword).toBe('pw-a');
    expect(s.slots.get(s.b)!.currentMasterPassword).toBe('pw-b');
  });

  it('an edit in vault A, with vault B selected, backs up vault A only', () => {
    const s = fakeState({ engine: true });
    wireBackupServices(s as never, 'pw-a');
    s.vault = s.b;
    wireBackupServices(s as never, 'pw-b');
    s.a.mutate();
    expect(s.log).toEqual(['A.cloud.mutation', 'A.local.mutation']);
  });

  it('each private vault has its own file watcher, and it reloads that vault', () => {
    vi.useFakeTimers();
    const s = fakeState({ engine: false });
    wireBackupServices(s as never, 'pw-a');
    s.vault = s.b;
    wireBackupServices(s as never, 'pw-b');
    expect(watchers.map((w) => [w.path, w.started])).toEqual([['/vaults/A.conduit', true], ['/vaults/B.conduit', true]]);
    watchers[0].onChange();
    vi.runAllTimers();
    expect(s.a.reloads).toEqual(['A']);
    expect(s.b.reloads).toEqual([]);
  });
});
