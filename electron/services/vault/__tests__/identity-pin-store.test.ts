// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
import { createIdentityPinStore } from '../identity-pin-store.js';

let dir: string;
let store: FakeSecureStore;
const make = () => createIdentityPinStore({ source: () => ({ store, platform: 'darwin' }), dir: () => dir });
const files = () => fs.readdirSync(dir).filter((f) => f.startsWith('identity-pins-'));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-pins-'));
  store = fakeSecureStore();
});

describe("the teammates' identity keys this computer trusts", () => {
  it('are kept per account in a file sealed by the OS store, and read back by the next run', async () => {
    await make().set('me', 'bob', 'KEY-BOB');
    await make().set('me', 'alice', 'KEY-ALICE');
    await make().set('other', 'bob', 'KEY-OTHER');
    expect(files()).toHaveLength(2);
    for (const f of files()) expect(fs.readFileSync(path.join(dir, f), 'latin1')).not.toContain('KEY-');
    const next = make();
    expect(await next.get('me', 'bob')).toBe('KEY-BOB');
    expect(await next.get('me', 'alice')).toBe('KEY-ALICE');
    expect(await next.get('other', 'bob')).toBe('KEY-OTHER');
    expect(await next.get('me', 'carol')).toBeNull();
  });

  it('keep every pin when several are set at once', async () => {
    const pins = make();
    await Promise.all(['a', 'b', 'c', 'd'].map((u) => pins.set('me', u, `KEY-${u}`)));
    for (const u of ['a', 'b', 'c', 'd']) expect(await make().get('me', u)).toBe(`KEY-${u}`);
  });

  it('are held for this run only where the OS store cannot encrypt', async () => {
    store.available = false;
    const pins = make();
    await pins.set('me', 'bob', 'KEY-BOB');
    expect(files()).toEqual([]);
    expect(await pins.get('me', 'bob')).toBe('KEY-BOB');
  });

  it('refuse to answer, rather than trust anew, when the OS store gave no key at this start', async () => {
    await make().set('me', 'bob', 'KEY-BOB');
    store.noKeyThisStart = true;
    await expect(make().get('me', 'bob')).rejects.toThrow();
    await expect(make().set('me', 'bob', 'KEY-OTHER')).rejects.toThrow();
    store.noKeyThisStart = false;
    expect(await make().get('me', 'bob')).toBe('KEY-BOB');
  });

  it('refuse to answer, rather than trust anew, when the saved file does not open', async () => {
    await make().set('me', 'bob', 'KEY-BOB');
    store.decryptFails = true;
    await expect(make().get('me', 'bob')).rejects.toThrow();
  });
});
