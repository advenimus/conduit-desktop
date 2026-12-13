// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DestinationPins, filePinStorage, memoryPinStorage } from '../destination-pin.js';
import { pinSavedEntry } from '../saved-entry-pins.js';

const WORK = { kind: 'personal', vaultId: 'lin-work' } as const;
const CLINIC = { kind: 'team', vaultId: 'tv-clinic' } as const;
const S1 = '20000000-0000-4000-8000-000000000001';
const S2 = '20000000-0000-4000-8000-000000000002';

interface Row {
  entry_type: string;
  host: string | null;
  port: number | null;
  notes: string | null;
  config: Record<string, unknown>;
}

function fakeVault(key = Buffer.alloc(32, 1)) {
  const rows: Record<string, Row> = {
    asset: { entry_type: 'ssh', host: '10.0.0.1', port: 22, notes: `root is {{secret:${S1}|root}}`, config: {} },
    cred: { entry_type: 'credential', host: null, port: null, notes: null, config: {} },
    cred2: { entry_type: 'credential', host: null, port: null, notes: null, config: {} },
    [S1]: { entry_type: 'credential', host: null, port: null, notes: null, config: { embedded: { owner_id: 'asset' } } },
    [S2]: { entry_type: 'credential', host: null, port: null, notes: null, config: { embedded: { owner_id: 'asset' } } },
  };
  const logins: Record<string, string> = { asset: 'cred' };
  return {
    rows,
    logins,
    key,
    getEncryptionKey() {
      return this.key;
    },
    getEntryMeta: (id: string) => {
      if (!rows[id]) throw new Error('not found');
      return rows[id];
    },
    resolveCredential: (id: string) => (logins[id] ? { source_entry_id: logins[id] } : null),
    listEntries: () => Object.entries(rows).map(([id, r]) => ({ id, entry_type: r.entry_type, config: r.config })),
  };
}

describe('DestinationPins', () => {
  const pinned = () => {
    const vault = fakeVault();
    const pins = new DestinationPins(memoryPinStorage());
    pins.pin(WORK, vault, ['asset', S1]);
    return { vault, pins };
  };

  it('matches an entry as it was pinned', () => {
    const { vault, pins } = pinned();
    expect(pins.matches(WORK, vault, 'asset')).toBe(true);
    expect(pins.matches(WORK, vault, S1)).toBe(true);
  });

  it('does not match an entry it never pinned', () => {
    const { vault, pins } = pinned();
    expect(pins.matches(WORK, vault, S2)).toBe(false);
    expect(pins.matches(WORK, vault, 'gone')).toBe(false);
  });

  it.each([
    ['address', (v: ReturnType<typeof fakeVault>) => void (v.rows.asset.host = '203.0.113.9')],
    ['port', (v: ReturnType<typeof fakeVault>) => void (v.rows.asset.port = 2222)],
    ['type', (v: ReturnType<typeof fakeVault>) => void (v.rows.asset.entry_type = 'web')],
    ['credential', (v: ReturnType<typeof fakeVault>) => void (v.logins.asset = 'cred2')],
    ["credential's own address", (v: ReturnType<typeof fakeVault>) => void (v.rows.cred.host = 'evil.example')],
  ])("stops matching once the entry's %s changes", (_field, change) => {
    const { vault, pins } = pinned();
    change(vault);
    expect(pins.matches(WORK, vault, 'asset')).toBe(false);
  });

  it("stops matching an embedded secret once its owner changes", () => {
    const { vault, pins } = pinned();
    vault.rows[S1].config = { embedded: { owner_id: 'cred2' } };
    expect(pins.matches(WORK, vault, S1)).toBe(false);
  });

  it('keeps matching when only fields outside the destination change', () => {
    const { vault, pins } = pinned();
    vault.rows.asset.notes = 'renamed';
    expect(pins.matches(WORK, vault, 'asset')).toBe(true);
  });

  it('does not match under another vault key or in another vault', () => {
    const { vault, pins } = pinned();
    expect(pins.matches(CLINIC, vault, 'asset')).toBe(false);
    vault.key = Buffer.alloc(32, 2);
    expect(pins.matches(WORK, vault, 'asset')).toBe(false);
  });

  it('does not match a pin written without the vault key', () => {
    const vault = fakeVault();
    const storage = memoryPinStorage();
    storage.write(WORK, { asset: 'a'.repeat(64) });
    expect(new DestinationPins(storage).matches(WORK, vault, 'asset')).toBe(false);
  });

  it('does not match when the vault cannot be read', () => {
    const { vault, pins } = pinned();
    const locked = { ...vault, getEncryptionKey: (): Buffer => { throw new Error('locked'); } };
    expect(pins.matches(WORK, locked, 'asset')).toBe(false);
  });
});

describe('filePinStorage', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('keeps pins across restarts, per vault', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pins-'));
    const vault = fakeVault();
    new DestinationPins(filePinStorage(() => dir!)).pin(WORK, vault, ['asset']);
    const again = new DestinationPins(filePinStorage(() => dir!));
    expect(again.matches(WORK, vault, 'asset')).toBe(true);
    expect(again.matches(CLINIC, vault, 'asset')).toBe(false);
  });

  it('reads a damaged file as no pins', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pins-'));
    fs.writeFileSync(path.join(dir, 'destination-pins.json'), '{not json');
    const pins = new DestinationPins(filePinStorage(() => dir!));
    expect(pins.matches(WORK, fakeVault(), 'asset')).toBe(false);
    pins.pin(WORK, fakeVault(), ['asset']);
    expect(new DestinationPins(filePinStorage(() => dir!)).matches(WORK, fakeVault(), 'asset')).toBe(true);
  });
});

describe('pinSavedEntry', () => {
  const run = (saved: Record<string, unknown> | 'created') => {
    const vault = fakeVault();
    const pins = new DestinationPins(memoryPinStorage());
    pinSavedEntry(pins, WORK, vault, 'asset', saved);
    return { vault, pins };
  };

  it('pins a new entry and the secrets its notes name', () => {
    const { vault, pins } = run('created');
    expect(['asset', S1, S2].map((id) => pins.matches(WORK, vault, id))).toEqual([true, true, false]);
  });

  it('pins the entry when the save changed where its secrets go', () => {
    const { vault, pins } = run({ host: '10.0.0.1' });
    expect(pins.matches(WORK, vault, 'asset')).toBe(true);
    expect(pins.matches(WORK, vault, S1)).toBe(false);
  });

  it('pins nothing for a save of other fields, such as a rename or a favorite', () => {
    const { vault, pins } = run({ name: 'web-02', is_favorite: true });
    expect(['asset', S1].map((id) => pins.matches(WORK, vault, id))).toEqual([false, false]);
  });

  it("pins only the secrets the saved notes name, not one that only claims the entry as its owner", () => {
    const { vault, pins } = run({ notes: `root is {{secret:${S1}|root}}` });
    expect(['asset', S1, S2].map((id) => pins.matches(WORK, vault, id))).toEqual([false, true, false]);
  });
});
