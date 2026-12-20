// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
import { requireAccountId } from '../account-id.js';

let dataDir = '';
vi.mock('electron', () => ({ safeStorage: {} }));
vi.mock('../../env-config.js', async (orig) => ({ ...(await orig<object>()), getDataDir: () => dataDir }));

const { getOrCreateDeviceId } = await import('../team-crypto.js');
const { createTeamKeyStore } = await import('../team-key-store.js');

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'account-id-'));
});
afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const BAD = ['../escape', 'a/b', 'a\\b', '', '.hidden', '-x', 'a b', 'a'.repeat(37), 'a\0b', '..'];

describe('account ids', () => {
  it('accepts backend ids', () => {
    for (const id of ['6acf9d610020fad67ba9', 'a', 'user_1.x-y', 'a'.repeat(36), '0123456789abcdef0123456789abcdef0123']) {
      expect(requireAccountId(id)).toBe(id);
    }
  });

  it.each(BAD)('refuses %j', (id) => {
    expect(() => requireAccountId(id)).toThrow('Invalid account id');
  });

  it('refuses a value that is not text', () => {
    expect(() => requireAccountId(undefined)).toThrow('Invalid account id');
    expect(() => requireAccountId(12)).toThrow('Invalid account id');
  });
});

describe('files named after an account id', () => {
  it('the device id file is never written for a bad id', () => {
    for (const id of BAD) expect(() => getOrCreateDeviceId(id)).toThrow('Invalid account id');
    expect(fs.readdirSync(dataDir)).toEqual([]);
    expect(fs.existsSync(path.join(path.dirname(dataDir), 'escape'))).toBe(false);
  });

  it('the device id of a good id is kept', () => {
    expect(getOrCreateDeviceId('user1')).toBe(getOrCreateDeviceId('user1'));
  });

  it('the team key store touches nothing for a bad id', async () => {
    const store = createTeamKeyStore({ dataDir: () => dataDir, source: () => ({ store: fakeSecureStore(), platform: 'darwin' }) });
    for (const id of BAD) {
      await expect(store.store(Buffer.from('k'), id)).rejects.toThrow('Invalid account id');
      await expect(store.load(id)).rejects.toThrow('Invalid account id');
      await expect(store.has(id)).rejects.toThrow('Invalid account id');
    }
    expect(fs.readdirSync(dataDir)).toEqual([]);
  });
});
