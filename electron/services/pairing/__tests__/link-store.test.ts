// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LinkRecord } from '../host-pairing.js';
import { KEY_CHECK_TEXT } from '../../secure-store/key-store.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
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
      if (plain !== KEY_CHECK_TEXT) sealed.push(plain);
      return Buffer.from(`sealed:${sealed.length}:${Buffer.from(plain).reverse().toString('base64')}`);
    },
    decryptStringAsync: async (bytes: Buffer) => {
      const text = bytes.toString();
      if (!text.startsWith('sealed:')) throw new Error('not sealed');
      return { result: Buffer.from(text.split(':')[2], 'base64').reverse().toString(), shouldReEncrypt: false };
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
    approvalKey: n % 2 === 1 ? APPROVAL_KEY : null,
  };
}

const APPROVAL_KEY = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);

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
    expect(a[0].approvalKey?.equals(APPROVAL_KEY)).toBe(true);
    expect(a[1].approvalKey).toBeNull();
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

  it('when the key store gave no key at this start, refuses to answer or change what it sealed, and opens it at the next start', async () => {
    const store = fakeSecureStore();
    const make = () => createLinkStore({ store, platform: 'linux', dir });
    await make().add('user-a', link(1));
    store.publicKeyThisStart = true;
    await expect(make().list('user-a')).rejects.toThrow();
    await expect(make().remove('user-a', link(1).linkId)).rejects.toThrow();
    await expect(make().add('user-a', link(2))).rejects.toBeInstanceOf(KeyStoreUnusableError);
    store.publicKeyThisStart = false;
    expect((await make().list('user-a')).map((l) => l.linkId)).toEqual([link(1).linkId]);
  });

  it('removes links sealed with the public key a Linux keyring that gave no key leaves, writing nothing back', async () => {
    const store = fakeSecureStore();
    await createLinkStore({ store, platform: 'linux', dir }).add('user-a', link(1));
    store.publicKeyThisStart = true;
    const [file] = fs.readdirSync(dir);
    fs.writeFileSync(path.join(dir, file), await store.encryptStringAsync('{"v":1,"links":[]}'));
    const links = createLinkStore({ store, platform: 'linux', dir });
    await links.remove('user-a', link(1).linkId);
    expect(await links.list('user-a')).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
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

  it('keeps every change when a link is added while another is removed', async () => {
    const links = createLinkStore({ store: fakeStore(), platform: 'darwin', dir });
    await links.add('user-a', link(1));
    await Promise.all([links.remove('user-a', link(1).linkId), links.add('user-a', link(2)), links.add('user-a', link(3))]);
    expect((await links.list('user-a')).map((l) => l.linkId)).toEqual([link(2).linkId, link(3).linkId]);
  });

  it('skips an entry with any key not its size, an id not a UUID, or no pairing time, keeps a name only as text, and reads a link paired before approval keys as having none', async () => {
    const store = fakeStore();
    const links = createLinkStore({ store, platform: 'darwin', dir });
    await links.add('user-a', link(1));
    const [file] = fs.readdirSync(dir);
    const good = JSON.parse(store.sealed.at(-1)!).links[0];
    const short = Buffer.alloc(31).toString('base64');
    const bad = [
      { hostPrivate: short }, { hostPublic: short }, { phonePublic: short }, { linkSecret: short }, { linkSecret: 7 },
      { approvalKey: short }, { approvalKey: Buffer.alloc(66, 4).toString('base64') }, { approvalKey: 7 },
      { linkId: 7 }, { linkId: `x${good.linkId}` }, { linkId: `${good.linkId}0` }, { hostId: 7 }, { hostId: 'nope' }, { hostId: `x${good.hostId}` }, { hostId: `${good.hostId}0` }, { pairedAt: '1' },
    ].map((patch, i) => ({ ...good, linkId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, ...patch }));
    const unnamed = { ...good, linkId: '00000000-0000-4000-8000-000000000999', remoteName: 5 };
    const { approvalKey: _dropped, ...pairedBefore } = { ...good, linkId: '00000000-0000-4000-8000-000000000998' };
    fs.writeFileSync(path.join(dir, file), await store.encryptStringAsync(JSON.stringify({ v: 1, links: [good, ...bad, unnamed, pairedBefore] })));
    const read = await links.list('user-a');
    expect(read.map((l) => l.linkId)).toEqual([good.linkId, unnamed.linkId, pairedBefore.linkId]);
    expect(read[1].remoteName).toBeNull();
    expect(read[2].approvalKey).toBeNull();
    fs.writeFileSync(path.join(dir, file), await store.encryptStringAsync(JSON.stringify({ v: 2, links: [good] })));
    expect(await links.list('user-a')).toEqual([]);
    fs.writeFileSync(path.join(dir, file), await store.encryptStringAsync(JSON.stringify({ v: 1, links: {} })));
    expect(await links.list('user-a')).toEqual([]);
  });

  it('names the file by a hash of the account, closes the folder to other users, and seals again under a moved key', async () => {
    fs.chmodSync(dir, 0o755);
    const store = fakeStore();
    const links = createLinkStore({ store, platform: 'darwin', dir });
    await links.add('user-a', link(1));
    const [file] = fs.readdirSync(dir);
    expect(file).toMatch(/^links-[0-9a-f]{32}\.sealed$/);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    const moved = { ...store, decryptStringAsync: async (b: Buffer) => ({ ...(await store.decryptStringAsync(b)), shouldReEncrypt: true }) };
    const before = fs.readFileSync(path.join(dir, file));
    const seals = store.sealed.length;
    expect(await createLinkStore({ store: moved, platform: 'darwin', dir }).list('user-a')).toHaveLength(1);
    expect(store.sealed).toHaveLength(seals + 1);
    expect(fs.readFileSync(path.join(dir, file)).equals(before)).toBe(false);
    expect(await links.list('user-a')).toHaveLength(1);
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
