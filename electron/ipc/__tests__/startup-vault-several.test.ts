// @vitest-environment node
/**
 * Several vaults set to open at start: each opens, each with its own saved unlock, and a vault
 * without one asks for its own password (main side, through the IPC channels).
 */
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown> | unknown;
const handlers = new Map<string, Handler>();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-several-'));
const WORK = path.join(tmp, 'Work.conduit');
const HOME = path.join(tmp, 'Home.conduit');
const NOTES = path.join(tmp, 'Notes.conduit');
for (const f of [WORK, HOME, NOTES]) fs.writeFileSync(f, 'x');
const LINEAGE: Record<string, string> = { [WORK]: 'L1', [HOME]: 'L2', [NOTES]: 'L3' };
const notes = { kind: 'personal', path: NOTES, lineageId: 'L3' };
const work = { kind: 'personal', path: WORK, lineageId: 'L1' };
const home = { kind: 'personal', path: HOME, lineageId: 'L2' };

const world = {
  settings: {} as Record<string, unknown>,
  entries: new Map<string, { password: string; userId: string | null }>(),
  opened: [] as { path: string; source: string; password: string }[],
  refuse: new Map<string, Error>(),
  held: new Set<string>(),
};

vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: Handler) => handlers.set(c, fn) }, app: { getPath: () => tmp } }));
vi.mock('../settings.js', () => ({
  readSettings: () => ({ last_vault_type: null, ...world.settings }),
  writeSettings: (s: Record<string, unknown>) => {
    world.settings = s;
  },
  updateRecentVaults: () => undefined,
}));
vi.mock('../../services/vault/auto-unlock-electron.js', () => ({
  getAutoUnlockStore: () => ({
    status: async () => ({ usable: true, reason: 'ok', backend: 'keychain', storeName: 'system keychain' }),
    dir: () => tmp,
    sealPassword: async (l: string, userId: string | null, password: string, keep: readonly string[] = []) => {
      for (const k of [...world.entries.keys()]) if (k !== l && !keep.includes(k)) world.entries.delete(k);
      world.entries.set(l, { password, userId });
      return { ok: true };
    },
    readPassword: async (l: string) => {
      const e = world.entries.get(l);
      return e ? { kind: 'ok', ...e } : { kind: 'missing' };
    },
    hasEntry: (l: string) => world.entries.has(l),
    removeEntry: (l: string) => world.entries.delete(l),
    removeAll: () => {
      const n = world.entries.size;
      world.entries.clear();
      return n;
    },
    removeExposed: () => 0,
    removeAllExcept: (keep: string | readonly string[] | null) => {
      const kept = keep === null ? [] : typeof keep === 'string' ? [keep] : keep;
      let n = 0;
      for (const k of [...world.entries.keys()]) if (!kept.includes(k)) n += world.entries.delete(k) ? 1 : 0;
      return n;
    },
  }),
}));
vi.mock('../../services/vault/startup-modifiers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/vault/startup-modifiers.js')>()),
  probeMacModifiers: async () => false,
}));
vi.mock('../../services/vault/biometric.js', () => ({ getBiometricService: () => ({ authenticate: async () => false }) }));
vi.mock('../biometric-lineage.js', () => ({ isBiometricEnabledForPath: async () => false }));

const passwords = new Map<string, string>();
const heldVault = (p: string) => ({ lineageId: LINEAGE[p], path: p, vault: { name: p, isUnlocked: () => true } });
const fakeState = {
  teamVaultManager: { openVaultIds: () => [] },
  openVaults: { get: (id: string) => ([...world.held].some((p) => LINEAGE[p] === id) ? { kind: 'personal' as const } : null) },
  backupSlotOf: (v: { name: string }) => ({ currentMasterPassword: passwords.get(v.name) ?? null }),
  appSync: {
    lineageForPath: async (p: string) => LINEAGE[p] ?? null,
    heldVaults: () => [...world.held].map(heldVault),
    heldForPath: (p: string) => (world.held.has(p) ? heldVault(p) : null),
    cancelOpening: async () => undefined,
  },
  authService: {
    hasInitialized: () => true,
    getAuthState: () => ({ user: { id: 'user-a' } }),
    onInitialized: () => undefined,
    onStateChange: () => undefined,
  },
  selectVaultFile: () => undefined,
  getMainWindow: () => null,
};
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => fakeState } }));

const events = await import('../vault-events.js');
vi.mock('../vault-unlock.js', () => ({
  openPersonalAndFinish: async (_s: unknown, req: { source: string; password: string; path: string }, onRefused?: (e: unknown) => Promise<void>) => {
    const refusal = world.refuse.get(req.path);
    if (refusal) {
      await onRefused?.(refusal);
      throw refusal;
    }
    world.opened.push({ path: req.path, source: req.source, password: req.password });
    world.held.add(req.path);
    passwords.set(req.path, req.password);
    events.emitPersonalUnlocked({ source: req.source as never, lineageId: LINEAGE[req.path] });
    return { lineageId: LINEAGE[req.path], shared: true, engine: true };
  },
}));
vi.mock('../vault-lock-flow.js', () => ({ lockPersonalVaultOf: async () => false }));

const sv = await import('../startup-vault.js');

class FakeWindow extends EventEmitter {
  readonly sent: string[] = [];
  readonly webContents = Object.assign(new EventEmitter(), { send: (c: string) => this.sent.push(c) });
  isDestroyed() {
    return false;
  }
}

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);
const win = new FakeWindow();

function lock(cause: 'window-close' | 'other', paths: string[]) {
  for (const p of paths) world.held.delete(p);
  events.emitPersonalLocked({ cause, paths });
}

beforeAll(() => {
  sv.initStartupVault({ switchSet: false });
  sv.registerStartupVaultHandlers();
  sv.attachStartupWindow(win as never);
  sv.noteMainWindowShown(win as never);
});

beforeEach(() => {
  silenceConsole();
  world.settings = { startup_vault: [work, home] };
  world.entries.clear();
  world.entries.set('L1', { password: 'work-pw', userId: 'user-a' });
  world.entries.set('L2', { password: 'home-pw', userId: 'user-a' });
  world.opened = [];
  world.refuse.clear();
  world.held.clear();
  passwords.clear();
});

const autoStep = (p: string, name: string, vaultId: string, auto = true) => ({ kind: 'personal', path: p, name, auto, vaultId });

describe('several vaults set to open at start', () => {
  it('each vault opens with its own saved unlock, a vault without one asks for its own password, and nothing else opens', async () => {
    world.settings = { startup_vault: [notes, work, home] };
    world.entries.set('L9', { password: 'stray', userId: 'user-a' });
    expect(await call('vault_startup_plan')).toEqual({
      kind: 'several',
      steps: [autoStep(WORK, 'Work', 'L1'), autoStep(HOME, 'Home', 'L2'), autoStep(NOTES, 'Notes', 'L3', false)],
      missing: [],
    });
    expect(world.entries.has('L9')).toBe(false);
    await expect(call('vault_auto_unlock', {})).rejects.toThrow('Name the startup vault to unlock.');
    expect(await call('vault_auto_unlock', { vaultId: 'L9' })).toEqual({ ok: false, fallback: 'not-allowed' });
    expect(await call('vault_auto_unlock', { vaultId: 'L3' })).toEqual({ ok: false, fallback: 'not-allowed' });
    expect(world.opened).toEqual([]);
    expect(await call('vault_auto_unlock', { vaultId: 'L1' })).toEqual({ ok: true });
    expect(await call('vault_auto_unlock', { vaultId: 'L2' })).toEqual({ ok: true });
    expect(world.opened).toEqual([
      { path: WORK, source: 'auto_unlock', password: 'work-pw' },
      { path: HOME, source: 'auto_unlock', password: 'home-pw' },
    ]);
    expect(await call('vault_auto_unlock', { vaultId: 'L1' })).toEqual({ ok: false, fallback: 'not-allowed' });
    expect(await call('auto_unlock_status')).toMatchObject({ savedPaths: [WORK, HOME], startupVaults: [notes, work, home] });

    // After a close, only the vault that opened by itself and was not locked since opens again.
    lock('other', [HOME]);
    lock('window-close', [WORK]);
    sv.noteMainWindowShown(win as never);
    expect(win.sent).toEqual([sv.STARTUP_AGAIN_EVENT]);
    expect(await call('vault_startup_plan')).toEqual({ kind: 'personal', path: WORK, name: 'Work', auto: true, vaultId: 'L1' });
    expect(await call('vault_auto_unlock', { vaultId: 'L1' })).toEqual({ ok: true });
  });
});

describe('choosing the startup vaults one by one', () => {
  it('Open at Startup adds a vault; Stop opening at startup removes only that one and forgets only its saved unlock', async () => {
    world.settings = { startup_vault: work };
    await call('startup_vault_add', { kind: 'personal', path: HOME });
    await call('startup_vault_add', { kind: 'team', teamVaultId: 't1' });
    expect(world.settings.startup_vault).toEqual([work, home, { kind: 'team', teamVaultId: 't1' }]);
    expect(await call('startup_vault_remove', { kind: 'personal', path: WORK })).toMatchObject({ forgot: true });
    expect(world.settings.startup_vault).toEqual([home, { kind: 'team', teamVaultId: 't1' }]);
    expect([...world.entries.keys()]).toEqual(['L2']);
    await expect(call('startup_vault_add', { kind: 'hub' })).rejects.toThrow('Choose a vault');
  });

  it('turning automatic unlock off for one vault keeps the others\' saved unlock and every startup vault', async () => {
    await call('auto_unlock_disable', { vaultPath: HOME });
    expect([...world.entries.keys()]).toEqual(['L1']);
    expect(world.settings.startup_vault).toEqual([work, home]);
  });

  it('turning it on for a second vault keeps the first one\'s saved unlock', async () => {
    world.settings = { startup_vault: work };
    world.entries.delete('L2');
    world.held.add(HOME);
    passwords.set(HOME, 'home-typed');
    events.emitPersonalUnlocked({ source: 'vault_unlock', lineageId: 'L2' });
    expect(await call('auto_unlock_enable', { vaultId: 'L2', proof: { kind: 'recent-unlock' } })).toMatchObject({ savedPaths: [WORK, HOME], onVaultIds: ['L2'] });
    expect(world.entries.get('L1')?.password).toBe('work-pw');
    expect(world.entries.get('L2')?.password).toBe('home-typed');
    expect(world.settings.startup_vault).toEqual([work, home]);
  });

  it('a closed vault stops opening at start and loses its saved unlock; the others keep both', async () => {
    sv.stopOpeningAtStart(work as never);
    expect(world.settings.startup_vault).toEqual(home);
    expect([...world.entries.keys()]).toEqual(['L2']);
    const { parseStartupVaults, planStartupVaults } = await import('../startup-plan.js');
    const start = planStartupVaults({
      skipRequested: false,
      startup: parseStartupVaults(world.settings.startup_vault),
      lastVaultType: null,
      launchHasUrl: false,
      storeUsable: true,
      rearmed: null,
      personalFacts: () => ({ fileExists: true, lineageMatches: true, entryExists: true, alreadyOpen: false }),
      teamOpen: () => false,
    });
    expect(start.plan).toMatchObject({ kind: 'personal', path: HOME });
    sv.stopOpeningAtStart(home as never);
    expect(world.settings.startup_vault).toEqual({ kind: 'hub' });
  });

  it('closing a vault leaves a setting on the last-team-vault rule as it is', () => {
    world.settings = { startup_vault: null };
    sv.stopOpeningAtStart(work as never);
    expect(world.settings.startup_vault).toBeNull();
  });
});
