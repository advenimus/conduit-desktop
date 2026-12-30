// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
import { openSecret, sealSecret } from '../../secure-store/secure-store.js';
import { createIdentityPinStore } from '../identity-pin-store.js';

let dir: string;
let store: FakeSecureStore;
const make = () => createIdentityPinStore({ source: () => ({ store, platform: 'darwin' }), dir: () => dir });
const pin = (key: string, name = 'Bob', email = 'bob@acme.test') => ({ key, person: { name, email } });
const files = () => fs.readdirSync(dir).filter((f) => f.startsWith('identity-pins-'));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-pins-'));
  store = fakeSecureStore();
});

describe("the teammates' identity keys this computer trusts", () => {
  it('are kept per account in a file sealed by the OS store, and read back by the next run', async () => {
    await make().set('me', 'bob', pin('KEY-BOB'));
    await make().set('me', 'alice', pin('KEY-ALICE', 'Alice', 'alice@acme.test'));
    await make().set('other', 'bob', { key: 'KEY-OTHER', person: null });
    expect(files()).toHaveLength(2);
    for (const f of files()) expect(fs.readFileSync(path.join(dir, f), 'latin1')).not.toMatch(/KEY-|acme/);
    const next = make();
    expect(await next.get('me', 'bob')).toEqual(pin('KEY-BOB'));
    expect(await next.get('me', 'alice')).toEqual(pin('KEY-ALICE', 'Alice', 'alice@acme.test'));
    expect(await next.get('other', 'bob')).toEqual({ key: 'KEY-OTHER', person: null });
    expect(await next.get('me', 'carol')).toBeNull();
  });

  it('keep every pin when several are set at once', async () => {
    const pins = make();
    await Promise.all(['a', 'b', 'c', 'd'].map((u) => pins.set('me', u, pin(`KEY-${u}`))));
    for (const u of ['a', 'b', 'c', 'd']) expect(await make().get('me', u)).toEqual(pin(`KEY-${u}`));
  });

  it('are held for this run only where the OS store cannot encrypt', async () => {
    store.available = false;
    const pins = make();
    await pins.set('me', 'bob', pin('KEY-BOB'));
    expect(files()).toEqual([]);
    expect(await pins.get('me', 'bob')).toEqual(pin('KEY-BOB'));
  });

  it('refuse to answer, rather than trust anew, when the OS store gave no key at this start', async () => {
    await make().set('me', 'bob', pin('KEY-BOB'));
    store.noKeyThisStart = true;
    await expect(make().get('me', 'bob')).rejects.toThrow();
    await expect(make().set('me', 'bob', pin('KEY-OTHER'))).rejects.toThrow();
    store.noKeyThisStart = false;
    expect(await make().get('me', 'bob')).toEqual(pin('KEY-BOB'));
  });

  it('refuse to answer, rather than trust anew, when the saved file does not open', async () => {
    await make().set('me', 'bob', pin('KEY-BOB'));
    store.decryptFails = true;
    await expect(make().get('me', 'bob')).rejects.toThrow();
  });

  /** Seals `content` as the pin file of the account `me`. */
  async function writeFile(content: unknown): Promise<void> {
    await make().set('me', 'x', pin('X'));
    fs.writeFileSync(path.join(dir, files()[0]), await sealSecret(store, JSON.stringify(content)));
  }

  it('still load from a file that has keys without names, and keep them when another one is saved', async () => {
    await writeFile({ v: 1, pins: { bob: 'KEY-BOB', alice: 'KEY-ALICE' } });
    expect(await make().get('me', 'bob')).toEqual({ key: 'KEY-BOB', person: null });
    await make().set('me', 'alice', pin('KEY-ALICE', 'Alice', 'alice@acme.test'));
    expect(await make().get('me', 'bob')).toEqual({ key: 'KEY-BOB', person: null });
    expect(await make().get('me', 'alice')).toEqual(pin('KEY-ALICE', 'Alice', 'alice@acme.test'));
  });

  it('stay readable as plain keys for an app that saves no names', async () => {
    await make().set('me', 'bob', pin('KEY-BOB'));
    const saved = JSON.parse(await openSecret(store, fs.readFileSync(path.join(dir, files()[0])), () => undefined));
    expect(saved).toMatchObject({ v: 1, pins: { bob: 'KEY-BOB' } });
  });

  it('count a name that is not whole as no name', async () => {
    await writeFile({ v: 1, pins: { bob: 'KEY-BOB', cy: 'KEY-CY' }, people: { bob: { name: 'Bob' }, cy: null } });
    expect(await make().get('me', 'bob')).toEqual({ key: 'KEY-BOB', person: null });
    expect(await make().get('me', 'cy')).toEqual({ key: 'KEY-CY', person: null });
  });
});
