// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readCloudManifest, writeManifestEntry } from '../cloud-manifest.js';

/** A bucket holding files in memory, each request answered a moment later. */
function fakeDb() {
  const files = new Map<string, Buffer>();
  const later = () => new Promise<void>((resolve) => setImmediate(resolve));
  const bucket = {
    download: async (path: string) => {
      const file = files.get(path);
      await later();
      return file ? { data: new Blob([new Uint8Array(file)]), error: null } : { data: null, error: { message: 'not found' } };
    },
    upload: async (path: string, blob: Buffer) => {
      await later();
      files.set(path, blob);
      return { error: null };
    },
  };
  return { storage: { from: () => bucket } } as never;
}

const entry = (name: string) => ({ name, lastSyncedAt: '2026-12-22T10:00:00.000Z', size: 1 });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('the list of vaults in the cloud', () => {
  it('keeps both vaults when two are backed up at once', async () => {
    const db = fakeDb();
    await Promise.all([writeManifestEntry(db, 'vaults', 'u1', 'v1', entry('Home')), writeManifestEntry(db, 'vaults', 'u1', 'v2', entry('Work'))]);
    expect((await readCloudManifest(db, 'vaults', 'u1'))?.vaults).toEqual({ v1: entry('Home'), v2: entry('Work') });
  });

  it('keeps a vault backed up while another is taken out', async () => {
    const db = fakeDb();
    await writeManifestEntry(db, 'vaults', 'u1', 'v1', entry('Home'));
    await Promise.all([writeManifestEntry(db, 'vaults', 'u1', 'v2', entry('Work')), writeManifestEntry(db, 'vaults', 'u1', 'v1', null)]);
    expect((await readCloudManifest(db, 'vaults', 'u1'))?.vaults).toEqual({ v2: entry('Work') });
  });
});
