// @vitest-environment node
/**
 * Wiring each vault's backups at unlock: a vault's backups keep reading that vault (its own
 * working copy snapshot, its own file), and its file watcher reloads that vault, whichever other
 * vault opens later.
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
const backups = vi.hoisted(() => ({
  current: {} as Record<string, { enabled: boolean; path: string | null; retention_days: number }>,
}));
vi.mock('../settings.js', () => ({
  readSettings: () => ({ local_backups: backups.current, local_backup_legacy: null }),
  writeSettings: () => undefined,
  updateRecentVaults: () => undefined,
  updateLastVaultContext: () => undefined,
}));
vi.mock('../biometric-lineage.js', () => ({ migrateBiometricKey: () => undefined }));

const { wireBackupServices } = await import('../vault-wiring.js');

const target = (v: { name: string; getFilePath(): string }) => ({ lineageId: `lineage-${v.name}`, vault: v as never, path: v.getFilePath() });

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
  const state = {
    log,
    a,
    b,
    slots,
    backupSlotOf: (v: unknown) => slots.get(v)!,
    authService: { getAuthState: () => ({ isAuthenticated: true, user: { id: 'user-1' }, profile: { tier: { features: { cloud_sync_enabled: true } } } }) },
    getMainWindow: () => null,
    appSync: {
      isEngineManaged: () => opts.engine,
      snapshotForBackup: vi.fn(async (_target: string, _lineageId: string) => undefined),
    },
  };
  return state;
}

beforeEach(() => {
  silenceConsole();
  watchers.length = 0;
  backups.current = {
    'lineage-A': { enabled: true, path: '/backups', retention_days: 30 },
    'lineage-B': { enabled: true, path: '/backups', retention_days: 30 },
  };
});

afterEach(() => vi.useRealTimers());

describe('each vault\'s backups read that vault', () => {
  it('a synced vault\'s backups snapshot its own working copy after another vault opens', async () => {
    const s = fakeState({ engine: true });
    wireBackupServices(s as never, target(s.a), 'pw-a');
    wireBackupServices(s as never, target(s.b), 'pw-b');
    const backupOfA = s.slots.get(s.a)!.configured.local!;
    expect(backupOfA.vaultId).toBe('vault-id-A');
    await backupOfA.snapshot!('/tmp/target');
    expect(s.appSync.snapshotForBackup).toHaveBeenCalledWith('/tmp/target', 'lineage-A');
    expect(s.slots.get(s.a)!.currentMasterPassword).toBe('pw-a');
    expect(s.slots.get(s.b)!.currentMasterPassword).toBe('pw-b');
  });

  it('an edit in vault A, with vault B open too, backs up vault A only', () => {
    const s = fakeState({ engine: true });
    wireBackupServices(s as never, target(s.a), 'pw-a');
    wireBackupServices(s as never, target(s.b), 'pw-b');
    s.a.mutate();
    expect(s.log).toEqual(['A.cloud.mutation', 'A.local.mutation']);
  });

  it('each private vault has its own file watcher, and it reloads that vault', () => {
    vi.useFakeTimers();
    const s = fakeState({ engine: false });
    wireBackupServices(s as never, target(s.a), 'pw-a');
    wireBackupServices(s as never, target(s.b), 'pw-b');
    expect(watchers.map((w) => [w.path, w.started])).toEqual([['/vaults/A.conduit', true], ['/vaults/B.conduit', true]]);
    watchers[0].onChange();
    vi.runAllTimers();
    expect(s.a.reloads).toEqual(['A']);
    expect(s.b.reloads).toEqual([]);
  });
});

describe('local backup follows each vault\'s own setting', () => {
  it('a vault whose backup is off stays off while another vault backs up', () => {
    backups.current = {
      'lineage-A': { enabled: true, path: '/backups-a', retention_days: 7 },
      'lineage-B': { enabled: false, path: null, retention_days: 30 },
    };
    const s = fakeState({ engine: true });
    wireBackupServices(s as never, target(s.a), 'pw-a');
    wireBackupServices(s as never, target(s.b), 'pw-b');
    expect(s.slots.get(s.a)!.configured.local).toMatchObject({ backupPath: '/backups-a', retentionDays: 7 });
    expect(s.slots.get(s.b)!.configured.local).toBeNull();
  });
});
