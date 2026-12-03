// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LinkRecord } from '../host-pairing.js';
import { createLinkStore, KeyStoreUnusableError } from '../link-store.js';
import { generateKeyPair } from '../noise.js';

/** A secure store that really seals: AES under a key this fake holds, so the file is never plain. */
function fakeStore(opts: { available?: boolean; backend?: string } = {}) {
  const sealed: string[] = [];
  return {
    sealed,
    isAsyncEncryptionAvailable: async () => opts.available ?? true,
    getSelectedStorageBackend: () => opts.backend ?? 'gnome_libsecret',
    encryptStringAsync: async (plain: string) => {
      sealed.push(plain);
      return Buffer.from(`sealed:${Buffer.from(plain).reverse().toString('base64')}`);
    },
    decryptStringAsync: async (bytes: Buffer) => {
      const text = bytes.toString();
      if (!text.startsWith('sealed:')) throw new Error('not sealed');
      return { result: Buffer.from(text.slice(7), 'base64').reverse().toString(), shouldReEncrypt: false };
    },
  };
}

function link(n: number): LinkRecord {
  const host = generateKeyPair();
  return {
    linkId: `00000000-0000-4000-8000-00000000000${n}`,
    hostId: '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11',
    hostPrivate: host.privateKey,
    hostPublic: host.publicKey,
    phonePublic: generateKeyPair().publicKey,
    linkSecret: Buffer.alloc(32, n),
    remoteName: `Phone ${n}`,
    pairedAt: 1_000 + n,
  };
}

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-links-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the link keys a host keeps', () => {
  it('keeps each paired link sealed by the key store, per account, and reads them back', async () => {
    const store = fakeStore();
    const links = createLinkStore({ store, platform: 'darwin', dir });
    await links.add('user-a', link(1));
    await links.add('user-a', link(2));
    await links.add('user-b', link(3));
    const a = await links.list('user-a');
    expect(a.map((l) => l.linkId)).toEqual([link(1).linkId, link(2).linkId]);
    expect(a[0].linkSecret.equals(Buffer.alloc(32, 1))).toBe(true);
    expect((await links.list('user-b')).map((l) => l.remoteName)).toEqual(['Phone 3']);
    for (const file of fs.readdirSync(dir)) {
      const bytes = fs.readFileSync(path.join(dir, file));
      expect(bytes.toString().startsWith('sealed:'), file).toBe(true);
      expect(bytes.toString()).not.toContain('user-a');
      expect(fs.statSync(path.join(dir, file)).mode & 0o077).toBe(0);
    }
  });

  it('writes nothing and says so where the key store does not protect secrets', async () => {
    for (const store of [fakeStore({ available: false }), fakeStore({ backend: 'basic_text' })]) {
      const links = createLinkStore({ store, platform: 'linux', dir });
      expect(await links.canKeep()).toBe(false);
      await expect(links.add('user-a', link(1))).rejects.toBeInstanceOf(KeyStoreUnusableError);
      expect(store.sealed).toEqual([]);
      expect(fs.readdirSync(dir)).toEqual([]);
      expect(await links.list('user-a')).toEqual([]);
    }
  });

  it('has no links for an account that paired none, and replaces a link paired again under the same id', async () => {
    const links = createLinkStore({ store: fakeStore(), platform: 'darwin', dir });
    expect(await links.list('nobody')).toEqual([]);
    await links.add('user-a', link(1));
    await links.add('user-a', { ...link(1), remoteName: 'Renamed' });
    expect((await links.list('user-a')).map((l) => l.remoteName)).toEqual(['Renamed']);
  });

  it('removes one link and keeps the others', async () => {
    const store = fakeStore();
    const links = createLinkStore({ store, platform: 'darwin', dir });
    await links.add('user-a', link(1));
    await links.add('user-a', link(2));
    const writes = store.sealed.length;
    await links.remove('user-a', link(9).linkId);
    expect(store.sealed).toHaveLength(writes);
    await links.remove('user-a', link(1).linkId);
    expect((await links.list('user-a')).map((l) => l.linkId)).toEqual([link(2).linkId]);
  });

  it('skips a damaged entry and keeps the rest', async () => {
    const store = fakeStore();
    const links = createLinkStore({ store, platform: 'darwin', dir });
    await links.add('user-a', link(1));
    const [file] = fs.readdirSync(dir);
    const json = JSON.parse(store.sealed.at(-1)!);
    json.links.push({ linkId: 'x', hostPrivate: 'short' });
    fs.writeFileSync(path.join(dir, file), await store.encryptStringAsync(JSON.stringify(json)));
    expect((await links.list('user-a')).map((l) => l.linkId)).toEqual([link(1).linkId]);
  });
});
