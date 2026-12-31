// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown> | unknown;
const handlers = new Map<string, Handler>();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-vault-'));
const WORK = path.join(tmp, 'Work.conduit');
fs.writeFileSync(WORK, 'x');

const world = {
  settings: {} as Record<string, unknown>,
  entries: new Map<string, { password: string; userId: string | null }>(),
  opened: [] as { source: string; password: string }[],
  lineage: 'L1' as string | null,
  user: 'user-a' as string | null,
  noKey: false,
  exposedRemovals: 0,
};

vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: Handler) => handlers.set(c, fn) }, app: { getPath: () => tmp } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => path.join(tmp, 'x.sock'), isNamedPipe: () => false }));
vi.mock('../settings.js', () => ({
  readSettings: () => ({ last_vault_type: null, ...world.settings }),
  fullAutoAllowed: () => world.settings.full_auto_allowed === true,
  writeSettings: (s: Record<string, unknown>) => {
    world.settings = s;
  },
  updateRecentVaults: () => undefined,
}));
vi.mock('../../services/vault/auto-unlock-electron.js', () => ({
  getAutoUnlockStore: () => ({
    status: async () => ({ usable: !world.noKey, reason: world.noKey ? 'no-key' : 'ok', backend: 'keychain', storeName: 'system keychain' }),
    removeExposed: () => {
      world.exposedRemovals += 1;
      return 0;
    },
    dir: () => tmp,
    sealPassword: async (l: string, userId: string | null, password: string) => {
      world.entries.clear();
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
    removeAllExcept: (keep: string | readonly string[] | null) => {
      const kept = keep === null ? [] : typeof keep === 'string' ? [keep] : keep;
      let n = 0;
      for (const k of [...world.entries.keys()]) if (!kept.includes(k)) n += world.entries.delete(k) ? 1 : 0;
      return n;
    },
  }),
}));
// The real probe asks macOS which modifier keys are held right now, so a Shift pressed anywhere on the machine would skip the plan.
vi.mock('../../services/vault/startup-modifiers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/vault/startup-modifiers.js')>()),
  probeMacModifiers: async () => false,
}));
vi.mock('../../services/vault/biometric.js', () => ({ getBiometricService: () => ({ authenticate: async () => false }) }));
vi.mock('../biometric-lineage.js', () => ({ isBiometricEnabledForPath: async () => false }));

/** The one personal vault the fake app holds open, with the password its backups hold. */
const personal = { isUnlocked: () => fakeState.held !== null };
const fakeState = {
  held: null as { lineageId: string; vault: typeof personal; path: string; password: string } | null,
  shown: [] as string[],
  teamVaultManager: { openVaultIds: () => [] },
  openVaults: { get: (id: string) => (fakeState.held?.lineageId === id ? { kind: 'personal' as const } : null) },
  backupSlotOf: () => ({ currentMasterPassword: fakeState.held?.password ?? null }),
  appSync: {
    lineageForPath: async () => world.lineage,
    heldVaults: () => (fakeState.held === null ? [] : [fakeState.held]),
    heldForPath: (p: string) => (fakeState.held?.path === p ? fakeState.held : null),
    cancelOpening: async () => undefined,
  },
  authService: {
    hasInitialized: () => true,
    getAuthState: () => ({ user: world.user === null ? null : { id: world.user } }),
    onInitialized: () => undefined,
    onStateChange: () => undefined,
  },
  selectVaultFile: (p: string) => void fakeState.shown.push(p),
  getMainWindow: () => null,
};
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => fakeState } }));

const events = await import('../vault-events.js');
vi.mock('../vault-unlock.js', () => ({
  openPersonalAndFinish: async (_s: unknown, req: { source: string; password: string; path: string }) => {
    world.opened.push({ source: req.source, password: req.password });
    fakeState.held = { lineageId: 'L1', vault: personal, path: req.path, password: req.password };
    events.emitPersonalUnlocked({ source: req.source as never, lineageId: 'L1' });
    return { lineageId: 'L1', shared: true, engine: true };
  },
}));
vi.mock('../vault-lock-flow.js', () => ({
  lockPersonalVaultOf: async (_s: unknown, lineageId: string, cause: 'window-close' | 'other' = 'other') => {
    const held = fakeState.held;
    if (held === null || held.lineageId !== lineageId) return false;
    fakeState.held = null;
    events.emitPersonalLocked({ cause, paths: [held.path] });
    return true;
  },
}));

const sv = await import('../startup-vault.js');
const { handleRequest } = await import('../../ipc-server/server.js');
const { oneOpenVault } = await import('../../ipc-server/__tests__/one-open-vault.js');

class FakeWindow extends EventEmitter {
  readonly sent: string[] = [];
  readonly webContents = Object.assign(new EventEmitter(), { send: (c: string) => this.sent.push(c) });
  isDestroyed() {
    return false;
  }
}

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);
const win = new FakeWindow();

const serverVault = { isUnlocked: () => true, listEntries: () => [] };
const serverState = {
  mcpConnections: new Map(),
  openVaults: oneOpenVault(serverVault, WORK, 'L1'),
  terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
  rdpManager: { get: () => undefined },
  vncManager: { get: () => undefined },
  webManager: { listSessions: () => [], beforeAgentRequest: async () => {} },
};

/** An MCP call from a program outside Conduit (no session token), with "Allow external agents" set as given. */
async function externalAgentCall(allow: boolean) {
  world.settings = { ...world.settings, allow_external_agents: allow, external_agent_mode: 'ask_for_changes' };
  return handleRequest({ type: 'ConnectionList', payload: {}, agent: { id: 'a', pid: 1, client: 'some-program' } }, serverState as never);
}

beforeAll(() => {
  sv.initStartupVault({ switchSet: false });
  sv.registerStartupVaultHandlers();
  sv.attachStartupWindow(win as never);
  sv.noteMainWindowShown(win as never);
});

beforeEach(() => {
  silenceConsole();
  world.settings = { startup_vault: { kind: 'personal', path: WORK, lineageId: 'L1' } };
  world.entries.clear();
  world.entries.set('L1', { password: 'saved', userId: 'user-a' });
  world.opened = [];
});

describe('startup vault runtime (docs/AUTO_UNLOCK.md 4.2 to 4.7)', () => {
  it('plans once, unlocks automatically, lets an external agent in at once while the switch is on, and re-arms after a close', async () => {
    expect(await call('vault_startup_plan')).toEqual({ kind: 'personal', path: WORK, name: 'Work', auto: true, vaultId: 'L1' });
    expect(await call('vault_startup_plan')).toEqual({ kind: 'none' });
    await expect(call('vault_auto_unlock', {})).rejects.toThrow('Name the startup vault to unlock.');
    expect(await call('vault_auto_unlock', { vaultId: 'L1' })).toEqual({ ok: true });
    expect(world.opened).toEqual([{ source: 'auto_unlock', password: 'saved' }]);
    expect(fakeState.shown).toEqual([WORK]);
    expect((await externalAgentCall(true)).type).toBe('Success');
    expect((await externalAgentCall(false)).payload).toMatchObject({ code: 'EXTERNAL_AGENTS_OFF' });
    expect(await call('auto_unlock_status')).toMatchObject({ onVaultIds: ['L1'], savedPaths: [WORK] });

    const { lockPersonalVaultOf } = await import('../vault-lock-flow.js');
    await lockPersonalVaultOf(fakeState as never, 'L1', 'window-close');
    // macOS reports 'show' when the window becomes visible on screen, which need not match the app's shows.
    win.emit('show');
    expect(win.sent).toEqual([]);
    sv.noteMainWindowShown(win as never);
    expect(win.sent).toEqual([sv.STARTUP_AGAIN_EVENT]);
    expect(await call('vault_startup_plan')).toMatchObject({ kind: 'personal', auto: true, vaultId: 'L1' });
    expect(await call('vault_auto_unlock', { vaultId: 'L1' })).toEqual({ ok: true });

    await lockPersonalVaultOf(fakeState as never, 'L1', 'window-close');
    sv.noteMainWindowShown(win as never);
    expect(world.exposedRemovals).toBe(0);
    world.noKey = true;
    expect(await call('vault_startup_plan')).toMatchObject({ kind: 'personal', auto: false, vaultId: 'L1' });
    expect(world.exposedRemovals).toBe(1);
    expect(world.entries.has('L1')).toBe(true);
    world.noKey = false;
    win.sent.pop();

    const { openPersonalAndFinish } = await import('../vault-unlock.js');
    await openPersonalAndFinish(fakeState as never, { path: WORK, password: 'saved', source: 'auto_unlock' });
    await lockPersonalVaultOf(fakeState as never, 'L1', 'other');
    await lockPersonalVaultOf(fakeState as never, 'L1', 'window-close');
    sv.noteMainWindowShown(win as never);
    expect(win.sent).toHaveLength(1);
    expect(await call('vault_startup_plan')).toEqual({ kind: 'none' });
  });

  it('a typed unlock records the proof the checkbox needs, once, for the vault the call names', async () => {
    const { openPersonalAndFinish } = await import('../vault-unlock.js');
    await openPersonalAndFinish(fakeState as never, { path: WORK, password: 'typed', source: 'vault_unlock' });
    world.entries.clear();
    await expect(call('auto_unlock_enable', { proof: { kind: 'recent-unlock' } })).rejects.toThrow('Unlock a personal vault first.');
    expect(await call('auto_unlock_enable', { vaultId: 'L1', proof: { kind: 'recent-unlock' } })).toMatchObject({ onVaultIds: ['L1'] });
    expect(world.entries.get('L1')).toEqual({ password: 'typed', userId: 'user-a' });
    await expect(call('auto_unlock_enable', { vaultId: 'L1', proof: { kind: 'recent-unlock' } })).rejects.toThrow('Unlock the vault again');
  });

  it('choosing another startup vault forgets the saved unlock; turning off keeps the choice', async () => {
    const res = (await call('startup_vault_set', { kind: 'hub' })) as { forgot: boolean };
    expect(res.forgot).toBe(true);
    expect(world.settings.startup_vault).toEqual({ kind: 'hub' });
    world.settings = { startup_vault: { kind: 'personal', path: WORK, lineageId: 'L1' } };
    world.entries.set('L1', { password: 'p', userId: null });
    expect((await call('startup_vault_set', { kind: 'personal', path: WORK })) as { forgot: boolean }).toMatchObject({ forgot: false });
    await call('auto_unlock_disable');
    expect(world.entries.size).toBe(0);
    expect(world.settings.startup_vault).toMatchObject({ kind: 'personal', path: WORK });
    await expect(call('startup_vault_set', { kind: 'personal', path: 'relative.conduit' })).rejects.toThrow();
  });
});
