// @vitest-environment node
import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshotOf } from './key-being-made.js';

vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const { CloudSyncService } = await import('../cloud-sync.js');
const { CLOUD_BLOB_V1, decryptFromCloud } = await import('../cloud-crypto.js');
const { CLOUD_BACKUP_PLAN_MESSAGE } = await import('../cloud-backup-plan.js');

const PASSWORD = 'pw';

const profileWith = (on: boolean) => ({ id: 'u1', tier: { features: { cloud_sync_enabled: on } } });

/**
 * `server.on` is the plan in Supabase. Like AuthService, getAuthState answers the profile read at
 * sign-in; only reloadProfile reads the plan again.
 */
function fakeAuth(server: { on: boolean }) {
  const upload = vi.fn<(storagePath: string, blob: Buffer) => Promise<{ error: null }>>(async () => ({ error: null }));
  const bucket = {
    upload,
    download: vi.fn(async () => ({ data: null, error: { message: 'not found' } })),
    list: vi.fn(async () => ({ data: [], error: null })),
    remove: vi.fn(async () => ({ error: null })),
  };
  let profile = profileWith(server.on);
  const auth = {
    getAuthState: () => ({ user: { id: 'u1' }, profile }),
    reloadProfile: vi.fn(async () => {
      profile = profileWith(server.on);
      return profile;
    }),
    getDb: () => ({ storage: { from: () => bucket } }),
  };
  return { auth, upload, bucket };
}

function configure(service: InstanceType<typeof CloudSyncService>, snapshot?: (t: string) => Promise<void>) {
  service.configure({ userId: 'u1', vaultId: 'v1', masterPassword: PASSWORD, vaultPath: '/nonexistent/shared.conduit', enabled: true, snapshot });
}

const VAULT_FILE = 'u1/v1/vault.enc';

const aSecond = () => new Promise<void>((resolve) => setTimeout(resolve, 1_000));

/** A cloud whose first upload to `file` ends only when told to, and which keeps what arrives last. */
function slowFirst(upload: ReturnType<typeof fakeAuth>['upload'], file: string) {
  let kept: Buffer | null = null;
  let sending = () => {};
  let finishFirst = () => {};
  const firstSending = new Promise<void>((resolve) => (sending = resolve));
  const finished = new Promise<void>((resolve) => (finishFirst = resolve));
  let first = true;
  upload.mockImplementation(async (storagePath, blob) => {
    if (storagePath !== file) return { error: null };
    if (first) {
      first = false;
      sending();
      await finished;
    }
    kept = blob;
    return { error: null };
  });
  return { firstSending, finishFirst: () => finishFirst(), kept: () => kept };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('CloudSyncService', () => {
  it('stays off at unlock when the plan has no cloud backup', () => {
    const { auth } = fakeAuth({ on: false });
    const service = new CloudSyncService(auth as never);
    configure(service);
    expect(service.getState()).toMatchObject({ enabled: false, status: 'disabled', error: CLOUD_BACKUP_PLAN_MESSAGE });
  });

  it('uploads a snapshot of the working copy, not the shared file', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const service = new CloudSyncService(auth as never);
    const snapshot = vi.fn(async (target: string) => fs.writeFileSync(target, 'working copy'));
    configure(service, snapshot);
    await service.syncNow();
    expect(snapshot).toHaveBeenCalledTimes(1);
    const blob = upload.mock.calls[0][1];
    expect(blob[0]).toBe(CLOUD_BLOB_V1);
    expect((await decryptFromCloud(blob, PASSWORD)).toString()).toBe('working copy');
    expect(service.getState().status).toBe('synced');
  });

  it('two uploads in the same second keep two backup snapshots (no name collision)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-09-26T14:03:07.250Z'));
      const { auth, upload } = fakeAuth({ on: true });
      const service = new CloudSyncService(auth as never);
      configure(service, async (t) => fs.writeFileSync(t, 'x'));
      await service.syncNow();
      await service.syncNow();
      const snapshots = () => upload.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('u1/v1/backups/'));
      await vi.waitFor(() => expect(snapshots()).toHaveLength(2));
      expect(new Set(snapshots()).size).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops uploading after a downgrade the profile read at sign-in does not show', async () => {
    const plan = { on: true };
    const { auth, upload } = fakeAuth(plan);
    const service = new CloudSyncService(auth as never);
    configure(service, async (t) => fs.writeFileSync(t, 'x'));
    plan.on = false;
    await expect(service.syncNow()).rejects.toThrow(CLOUD_BACKUP_PLAN_MESSAGE);
    expect(upload).not.toHaveBeenCalled();
    expect(service.getState()).toMatchObject({ enabled: false, error: CLOUD_BACKUP_PLAN_MESSAGE });
  });

  it('re-reads the plan before an upload after an edit', async () => {
    vi.useFakeTimers();
    try {
      const plan = { on: true };
      const { auth, upload } = fakeAuth(plan);
      const service = new CloudSyncService(auth as never);
      configure(service, async (t) => fs.writeFileSync(t, 'x'));
      plan.on = false;
      service.notifyMutation();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(auth.reloadProfile).toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
      expect(service.getState()).toMatchObject({ enabled: false, error: CLOUD_BACKUP_PLAN_MESSAGE });
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns itself off after an unlock when the plan changed since sign-in', async () => {
    const plan = { on: true };
    const { auth, upload } = fakeAuth(plan);
    const service = new CloudSyncService(auth as never);
    plan.on = false;
    configure(service, async (t) => fs.writeFileSync(t, 'x'));
    await vi.waitFor(() => expect(service.getState()).toMatchObject({ enabled: false, status: 'disabled', error: CLOUD_BACKUP_PLAN_MESSAGE }));
    service.notifyMutation();
    expect(upload).not.toHaveBeenCalled();
  });

  it('keeps uploading when the plan read fails (offline): the cached plan decides', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    auth.reloadProfile.mockRejectedValue(new Error('fetch failed'));
    const service = new CloudSyncService(auth as never);
    configure(service, async (t) => fs.writeFileSync(t, 'x'));
    await service.syncNow();
    expect(upload.mock.calls[0][0]).toBe('u1/v1/vault.enc');
    expect(service.getState()).toMatchObject({ enabled: true, status: 'synced' });
  });

  it('uploads nothing when the vault locks while the backup is being read', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const service = new CloudSyncService(auth as never);
    configure(service, async (t) => {
      service.disable();
      fs.writeFileSync(t, 'x');
    });
    await service.syncNow();
    expect(upload).not.toHaveBeenCalled();
    expect(service.getState()).toMatchObject({ enabled: false, status: 'disabled', error: null });
  });

  it('uploads nothing when the vault locks while the key is being made', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const service = new CloudSyncService(auth as never);
    const { snapshot, keyBeingMade } = snapshotOf('x');
    configure(service, snapshot);
    const done = service.syncNow();
    await keyBeingMade();
    service.disable();
    await done;
    expect(upload).not.toHaveBeenCalled();
    expect(service.getState()).toMatchObject({ enabled: false, status: 'disabled', error: null });
  });

  it('backs up again under the new password when it changes while the key is being made', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const service = new CloudSyncService(auth as never);
    const { snapshot, keyBeingMade } = snapshotOf('x');
    configure(service, snapshot);
    const done = service.syncNow();
    await keyBeingMade();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      service.configure({ userId: 'u1', vaultId: 'v1', masterPassword: 'new-pw', vaultPath: '/nonexistent/shared.conduit', enabled: true, snapshot });
      await done;
      expect(upload).not.toHaveBeenCalled();
      vi.advanceTimersByTime(6_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());
    expect((await decryptFromCloud(upload.mock.calls[0][1], 'new-pw')).toString()).toBe('x');
  });

  it('the newest of several uploads at once is the one that stays, when the first is slow', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, VAULT_FILE);
    const service = new CloudSyncService(auth as never);
    let content = 'before the edit';
    configure(service, async (t) => fs.writeFileSync(t, content));
    const first = service.syncNow();
    await cloud.firstSending;
    content = 'after the edit';
    const later = Promise.all([service.syncNow(), service.syncNow()]);
    await Promise.race([later, aSecond()]);
    cloud.finishFirst();
    await Promise.all([first, later]);
    expect((await decryptFromCloud(cloud.kept()!, PASSWORD)).toString()).toBe('after the edit');
    expect(service.getState().status).toBe('synced');
  });

  it('the newest copy stays when the vault locks and opens again while an older one is on its way', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, VAULT_FILE);
    const beforeLock = new CloudSyncService(auth as never);
    configure(beforeLock, async (t) => fs.writeFileSync(t, 'before the lock'));
    const slow = beforeLock.syncNow();
    await cloud.firstSending;
    beforeLock.disable();
    const afterUnlock = new CloudSyncService(auth as never);
    configure(afterUnlock, async (t) => fs.writeFileSync(t, 'after the unlock'));
    const later = afterUnlock.syncNow();
    await Promise.race([later, aSecond()]);
    cloud.finishFirst();
    await Promise.all([slow, later]);
    expect((await decryptFromCloud(cloud.kept()!, PASSWORD)).toString()).toBe('after the unlock');
  });

  it('a vault does not wait for the slow upload of another one', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, VAULT_FILE);
    const slowVault = new CloudSyncService(auth as never);
    configure(slowVault, async (t) => fs.writeFileSync(t, 'x'));
    const slow = slowVault.syncNow();
    await cloud.firstSending;
    const other = new CloudSyncService(auth as never);
    other.configure({ userId: 'u1', vaultId: 'v2', masterPassword: PASSWORD, vaultPath: '/vaults/Home.conduit', enabled: true, snapshot: async (t) => fs.writeFileSync(t, 'y') });
    await other.syncNow();
    expect(upload.mock.calls.map(([p]) => p)).toContain('u1/v2/vault.enc');
    cloud.finishFirst();
    await slow;
  });

  it.each(['/vaults/Work.conduit', 'C:\\Vaults\\Work.conduit'])('lists a vault under its own name when it locked while it was sent: %s', async (vaultPath) => {
    const { auth, upload } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, VAULT_FILE);
    const service = new CloudSyncService(auth as never);
    service.configure({ userId: 'u1', vaultId: 'v1', masterPassword: PASSWORD, vaultPath, enabled: true, snapshot: async (t) => fs.writeFileSync(t, 'x') });
    const slow = service.syncNow();
    await cloud.firstSending;
    service.disable();
    cloud.finishFirst();
    await slow;
    const list = await vi.waitFor(() => {
      const sent = upload.mock.calls.find(([p]) => p === 'u1/manifest.json');
      expect(sent).toBeDefined();
      return JSON.parse(sent![1].toString());
    });
    expect(list.vaults.v1.name).toBe('Work');
  });

  it('the newest backup snapshot holds the newest copy, when the steps after the first upload are slow', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, 'u1/manifest.json');
    const service = new CloudSyncService(auth as never);
    let content = 'before the edit';
    configure(service, async (t) => fs.writeFileSync(t, content));
    const snapshots = () => upload.mock.calls.filter(([p]) => p.startsWith('u1/v1/backups/')).map(([, blob]) => blob);
    await service.syncNow();
    await cloud.firstSending;
    content = 'after the edit';
    await service.syncNow();
    await Promise.race([vi.waitFor(() => expect(snapshots()).toHaveLength(1)), aSecond()]).catch(() => {});
    cloud.finishFirst();
    await vi.waitFor(() => expect(snapshots()).toHaveLength(2));
    expect((await decryptFromCloud(snapshots()[1], PASSWORD)).toString()).toBe('after the edit');
  });

  it('deleting the cloud copy waits for an upload on its way, so nothing is left behind', async () => {
    const { auth, upload, bucket } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, VAULT_FILE);
    const service = new CloudSyncService(auth as never);
    configure(service, async (t) => fs.writeFileSync(t, 'x'));
    const uploading = service.syncNow();
    await cloud.firstSending;
    const deleting = service.deleteCloudVault().then(() => service.disable());
    await Promise.race([deleting, aSecond()]);
    cloud.finishFirst();
    await Promise.all([uploading, deleting]);
    const deletedAt = bucket.remove.mock.invocationCallOrder[0];
    expect(bucket.remove).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls.map(([p]) => p).some((p) => p.startsWith('u1/v1/backups/'))).toBe(true);
    expect(Math.max(...upload.mock.invocationCallOrder)).toBeLessThan(deletedAt);
  });

  it('reads nothing for an upload whose vault locks while it waits for the one before', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const cloud = slowFirst(upload, VAULT_FILE);
    const service = new CloudSyncService(auth as never);
    const snapshot = vi.fn(async (t: string) => fs.writeFileSync(t, 'x'));
    configure(service, snapshot);
    const both = [service.syncNow()];
    await cloud.firstSending;
    both.push(service.syncNow());
    await new Promise((resolve) => setImmediate(resolve));
    service.disable();
    cloud.finishFirst();
    await Promise.all(both);
    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it('stays off when the vault locks while the plan is read before an upload', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const service = new CloudSyncService(auth as never);
    configure(service, async (t) => fs.writeFileSync(t, 'x'));
    const read = auth.reloadProfile.getMockImplementation()!;
    const done = service.syncNow();
    // The button's own check has begun; the next one is the upload's.
    auth.reloadProfile.mockImplementationOnce(async () => {
      service.disable();
      return read();
    });
    await done;
    expect(upload).not.toHaveBeenCalled();
    expect(service.getState()).toMatchObject({ enabled: false, status: 'disabled' });
  });

  it('never encrypts with a password that was replaced while the backup was being read', async () => {
    const { auth, upload } = fakeAuth({ on: true });
    const service = new CloudSyncService(auth as never);
    configure(service, async (t) => {
      service.configure({ userId: 'u1', vaultId: 'v1', masterPassword: 'new-pw', vaultPath: '/nonexistent/shared.conduit', enabled: true });
      fs.writeFileSync(t, 'x');
    });
    await service.syncNow();
    for (const [, blob] of upload.mock.calls) {
      await expect(decryptFromCloud(blob, 'new-pw')).resolves.toBeDefined();
    }
  });
});
