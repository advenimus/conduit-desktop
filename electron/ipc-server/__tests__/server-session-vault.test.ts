// @vitest-environment node
/**
 * Two vaults open at once, a personal vault "Work" and a team vault "Clinic", holding copies of the
 * same asset and its login under the same ids. Session requests act in the vault the session was
 * opened from, read from the session record, never from the vault in front.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }));
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => settings.full_auto_allowed === true }));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { clearSecretScrubber } = await import('../secret-guard.js');
const { ConduitVault } = await import('../../services/vault/vault.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { DestinationPins, memoryPinStorage } = await import('../../services/secrets/destination-pin.js');
type Vault = InstanceType<typeof ConduitVault>;
type Question = import('../../services/approval-queue.js').Question;
type SessionVault = import('../../services/session-record.js').SessionVault;

const ASSET = '6f1c2f9e-2222-4c1a-8a1a-000000000001';
const CRED = '6f1c2f9e-2222-4c1a-8a1a-000000000002';
const WEB = '6f1c2f9e-2222-4c1a-8a1a-000000000003';
const WORK_ONLY = '6f1c2f9e-2222-4c1a-8a1a-000000000004';
const DESKTOP = '6f1c2f9e-2222-4c1a-8a1a-000000000005';
const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const OTHER_AGENT = { id: 'agent-b', pid: 202, client: 'codex' };
const WORK = { id: 'lin-work', name: 'Work' };
const CLINIC = { id: 'tv-clinic', name: 'Clinic' };
const WORK_REF: SessionVault = { kind: 'personal', vaultId: WORK.id };
const CLINIC_REF: SessionVault = { kind: 'team', vaultId: CLINIC.id };
const PASSWORD = `{{cred:${CRED}.password}}`;

let dir: string;
let work: Vault;
let clinic: Vault;

function fill(vault: Vault, tag: string) {
  vault.createEntry({ id: CRED, name: `Admin (${tag})`, entry_type: 'credential', username: `${tag}-admin`, password: `${tag}-pass-value` });
  vault.createEntry({ id: ASSET, name: `web-01 (${tag})`, entry_type: 'ssh', host: `${tag}.example.test`, credential_id: CRED });
  vault.createEntry({ id: WEB, name: `Portal (${tag})`, entry_type: 'web', host: `https://${tag}.example.test`, credential_id: CRED });
  vault.createEntry({ id: DESKTOP, name: `Front desk (${tag})`, entry_type: 'rdp', host: 'desk.example.test', credential_id: CRED });
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-session-vault-'));
  work = new ConduitVault(path.join(dir, 'Work.conduit'));
  work.initialize('pw-for-tests');
  clinic = new ConduitVault(path.join(dir, 'clinic-team.conduit'));
  clinic.initialize('pw-for-tests');
  fill(work, 'work');
  fill(clinic, 'clinic');
  work.createEntry({ id: WORK_ONLY, name: 'db-01', entry_type: 'ssh', host: 'db.example.test' });
});

afterAll(() => {
  work.lock();
  clinic.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

let questions: Question[];
let answer: 'once' | 'deny';
let registry: InstanceType<typeof OpenVaultRegistry<Vault>>;

function makeState() {
  registry = new OpenVaultRegistry<Vault>();
  registry.open({ id: WORK.id, kind: 'personal', vault: work });
  registry.open({ id: CLINIC.id, kind: 'team', vault: clinic, name: 'Clinic', teamId: 'team-1' });
  const queue = new ApprovalQueue();
  queue.setNotifier({
    asked: (q) => {
      questions.push(q);
      queue.answer(q.request_id, { choice: answer, note: null });
    },
    answered: () => {},
  });
  const typed: { session: string; text: string }[] = [];
  const sshLogins: { host: string; username: string | undefined }[] = [];
  const screens = new Map<string, string>();
  const pages = new Map<string, string>();
  const terminals = new Set<string>();
  let next = 0;
  // The user saved these assets on this device.
  const destinationPins = new DestinationPins(memoryPinStorage());
  destinationPins.pin(WORK_REF, work, [ASSET, WEB, DESKTOP, WORK_ONLY]);
  destinationPins.pin(CLINIC_REF, clinic, [ASSET, WEB, DESKTOP]);
  return {
    openVaults: registry,
    destinationPins,
    vault: work,
    currentVaultPath: work.getFilePath(),
    personalLockReason: null,
    teamVaultManager: {
      getActiveVaultId: () => (registry.activeId() === CLINIC.id ? CLINIC.id : null),
      getActiveVaultName: () => 'Clinic',
    },
    getActiveVault: () => (registry.activeId() === CLINIC.id ? clinic : work),
    approvalQueue: queue,
    mcpConnections: new SessionRegistry(),
    authService: { getAuthState: () => ({ user: { id: 'user-1' }, profile: null }) },
    typed,
    sshLogins,
    screens,
    terminalManager: {
      listSessions: () => [...terminals],
      isAgentTerminal: () => false,
      isCommandGoingOut: () => false,
      isConnected: (id: string) => terminals.has(id),
      startReading: () => {},
      createSshSession: async (opts: { host: string; auth: { username?: string } }) => {
        sshLogins.push({ host: opts.host, username: opts.auth.username });
        const id = `ssh-${++next}`;
        terminals.add(id);
        return id;
      },
      execute: async (id: string, exec: { command: string }) => {
        typed.push({ session: id, text: exec.command });
        return { output: screens.get(id) ?? '', exit_code: 0 };
      },
      readScreen: async (id: string) => ({ lines: [screens.get(id) ?? ''], totalLines: 1, alternateScreen: false }),
      sendKeys: async (id: string, data: Uint8Array) => {
        typed.push({ session: id, text: new TextDecoder().decode(data) });
        return { screen: '' };
      },
      close: (id: string) => terminals.delete(id),
    },
    rdpManager: {
      get: (id: string) => (id.startsWith('rdp-')
        ? { getDimensions: () => ({ width: 1280, height: 800 }), isConnected: () => true, typeText: async (text: string) => { typed.push({ session: id, text }); } }
        : undefined),
    },
    vncManager: {
      get: (id: string) => (id.startsWith('vnc-')
        ? { isConnected: true, connection: {}, type: (text: string) => { typed.push({ session: id, text }); } }
        : undefined),
    },
    pages,
    sessionDrivers: { isTakenOver: () => false },
    webManager: {
      listSessions: () => [...pages.keys()].map((id) => ({ id, state: 'connected', url: pages.get(id) as string, title: '' })),
      getUrl: (id: string) => {
        const page = pages.get(id);
        if (page === undefined) throw new Error('not a web session');
        return page;
      },
      getFocusedFrameUrl: (id: string) => state.webManager.getUrl(id),
      typeText: async (id: string, text: string) => { typed.push({ session: id, text }); },
      fillInput: async (id: string, _selector: string, value: string) => { typed.push({ session: id, text: value }); return true; },
      agentPage: (id: string) => ({ key: id, checkable: true, scripted: false, secretTyped: false, secretGiven: false, secretInAddress: false, anyPageHoldsSecret: false }),
      markAgentPage: () => {},
      beforeAgentRequest: async () => {},
      agentEditsText: () => () => undefined,
    },
    closeSessions: async (ids: readonly string[]) => {
      for (const id of ids) {
        terminals.delete(id);
        state.mcpConnections.delete(id);
      }
    },
    openSession(id: string, type: string, vault: SessionVault | null, entryId: string | null) {
      state.mcpConnections.register({
        session_id: id, name: id, connection_type: type, host: null, port: null, status: 'connected', created_at: 0,
        origin: { vault, entryId, openedBy: MANUAL },
      });
    },
    openTerminal(id: string, vault: SessionVault | null, entryId: string | null, by: 'manual' | typeof AGENT = 'manual') {
      terminals.add(id);
      state.mcpConnections.register({
        session_id: id, name: entryId ? 'web-01' : 'Local Shell', connection_type: entryId ? 'ssh' : 'local_shell', host: null, port: null,
        status: 'connected', created_at: 0,
        origin: { vault, entryId, openedBy: by === 'manual' ? MANUAL : { kind: 'external_agent', agent: by } },
      });
    },
  };
}

let state: ReturnType<typeof makeState>;

beforeEach(() => {
  resetSessionClaimsForTest();
  clearSecretScrubber();
  settings.external_agent_mode = 'full_auto';
  questions = [];
  answer = 'once';
  state = makeState();
});

const call = (type: string, payload: Record<string, unknown> = {}, agent: unknown = AGENT) =>
  handleRequest({ type, payload, agent }, state as unknown as Parameters<typeof handleRequest>[1]);

async function ok(type: string, payload: Record<string, unknown> = {}, agent?: unknown) {
  const res = await call(type, payload, agent);
  expect([type, res.type, res.payload]).toMatchObject([type, 'Success', expect.anything()]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads of loosely typed results
  return res.payload as Record<string, any>;
}

async function refused(type: string, payload: Record<string, unknown> = {}, agent?: unknown) {
  const res = await call(type, payload, agent);
  expect([type, res.type]).toEqual([type, 'Error']);
  return res.payload as { code: string; message: string; reason?: string };
}

describe('opening an asset\'s session names its vault', () => {
  it('opens the asset of the vault it names, signs in with that vault\'s login and records that vault', async () => {
    const opened = await ok('ConnectionOpenEntry', { entry_id: ASSET, vault: 'Clinic' });
    expect(opened).toMatchObject({ entry_id: ASSET, name: 'web-01 (clinic)', vault: CLINIC });
    expect(state.sshLogins).toEqual([{ host: 'clinic.example.test', username: 'clinic-admin' }]);
    expect(state.mcpConnections.get(opened.session_id)?.origin).toMatchObject({ vault: CLINIC_REF, entryId: ASSET });
  });
});

describe('an asset\'s open desktop is shared, and says which vault it came from', () => {
  it('returns the open RDP session of the same machine with the vault and entry it was opened from', async () => {
    state.mcpConnections.register({
      session_id: 'rdp-work', name: 'Front desk (work)', connection_type: 'rdp', host: 'desk.example.test', port: 3389,
      status: 'connected', created_at: 0, origin: { vault: WORK_REF, entryId: DESKTOP, openedBy: MANUAL },
    });
    const opened = await ok('ConnectionOpenEntry', { entry_id: DESKTOP, vault: 'Clinic' });
    expect(opened).toMatchObject({ session_id: 'rdp-work', reused: true, entry_id: DESKTOP, name: 'Front desk (work)', vault: WORK });
  });
});

describe('opening an asset\'s session refuses rather than guesses', () => {
  it('with several vaults open, leaving out vault is refused with the open vaults listed', async () => {
    expect(await refused('ConnectionOpenEntry', { entry_id: ASSET })).toEqual({
      code: 'VAULT_REQUIRED',
      message: 'Several vaults are open, so say which one with vault (its id or name). Open vaults: "Work" (id lin-work), "Clinic" (id tv-clinic).',
    });
    expect(state.sshLogins).toEqual([]);
  });

  it('an asset that is not in the named vault is refused, never opened from the other vault', async () => {
    expect(await refused('ConnectionOpenEntry', { entry_id: WORK_ONLY, vault: 'Clinic' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(state.sshLogins).toEqual([]);
  });
});

/** Each question as the vault it names and how the secret would show at its own asset (undefined: off its asset). */
const asked = () => questions.map((q) => [q.vault.name, (q.detail as { reason?: string }).reason]);

describe('typing tools type secrets from the session\'s own vault', () => {
  it('a secret of the session\'s vault goes to its own asset while another vault is in front', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    registry.activate(CLINIC.id);
    await ok('TerminalExecute', { session_id: 's-work', command: `login ${PASSWORD}` });
    expect(asked()).toEqual([['Work', 'command']]);
    expect(state.typed).toEqual([{ session: 's-work', text: 'login work-pass-value' }]);
  });
});

describe('every typing tool types from the session\'s own vault', () => {
  it('types into a web asset\'s page on its saved site, from the vault the session came from', async () => {
    state.openSession('web-clinic', 'web', CLINIC_REF, WEB);
    state.pages.set('web-clinic', 'https://clinic.example.test/login');
    registry.activate(WORK.id);
    await ok('WebSessionFillInput', { session_id: 'web-clinic', selector: '#pw', value: PASSWORD });
    expect(questions).toEqual([]);
    await ok('WebSessionType', { session_id: 'web-clinic', text: PASSWORD });
    expect(asked()).toEqual([['Clinic', 'field']]);
    expect(state.typed).toEqual([{ session: 'web-clinic', text: 'clinic-pass-value' }, { session: 'web-clinic', text: 'clinic-pass-value' }]);
  });

  it('asks before typing into a web asset\'s page off its saved site', async () => {
    state.openSession('web-clinic', 'web', CLINIC_REF, WEB);
    state.pages.set('web-clinic', 'https://elsewhere.example.test/');
    answer = 'deny';
    expect(await refused('WebSessionFillInput', { session_id: 'web-clinic', selector: '#pw', value: PASSWORD })).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(questions.map((q) => q.vault)).toEqual([{ id: CLINIC.id, name: 'Clinic' }]);
  });

  it('types into an RDP and a VNC session of the asset from the vault they came from', async () => {
    state.openSession('rdp-clinic', 'rdp', CLINIC_REF, DESKTOP);
    state.openSession('vnc-work', 'vnc', WORK_REF, ASSET);
    registry.activate(WORK.id);
    await ok('RdpType', { connection_id: 'rdp-clinic', text: PASSWORD, delay_ms: 0 });
    registry.activate(CLINIC.id);
    await ok('VncType', { connection_id: 'vnc-work', text: PASSWORD });
    expect(asked()).toEqual([['Clinic', 'screen'], ['Work', 'screen']]);
    expect(state.typed).toEqual([{ session: 'rdp-clinic', text: 'clinic-pass-value' }, { session: 'vnc-work', text: 'work-pass-value' }]);
  });

  it('terminal keystrokes type a secret from the session\'s own vault', async () => {
    state.openTerminal('s-clinic', CLINIC_REF, ASSET);
    registry.activate(WORK.id);
    await ok('TerminalSendKeys', { session_id: 's-clinic', data: Array.from(new TextEncoder().encode(`${PASSWORD}\r`)) });
    expect(asked()).toEqual([['Clinic', 'terminal']]);
    expect(state.typed).toEqual([{ session: 's-clinic', text: 'clinic-pass-value\r' }]);
  });
});

describe('a secret from another vault is always asked', () => {
  it('a secret of another vault typed into an asset\'s session asks, naming the vault it comes from', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    answer = 'deny';
    expect(await refused('TerminalExecute', { session_id: 's-work', command: `login ${PASSWORD}`, vault: 'Clinic' })).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(state.typed).toEqual([]);
    expect(questions.map((q) => [q.kind, q.vault, q.detail])).toEqual([
      ['always_ask', { id: CLINIC.id, name: 'Clinic' }, expect.objectContaining({ type: 'type_secret', secrets: [expect.objectContaining({ target_name: 'Admin (clinic)' })] })],
    ]);
  });

  it('after Once, the other vault\'s value is typed', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    await ok('TerminalExecute', { session_id: 's-work', command: `login ${PASSWORD}`, vault: CLINIC.id });
    expect(questions).toHaveLength(1);
    expect(state.typed).toEqual([{ session: 's-work', text: 'login clinic-pass-value' }]);
  });

  it('a session of no vault types a secret only from the vault named, and always asks', async () => {
    state.openTerminal('shell', null, null);
    expect(await refused('TerminalExecute', { session_id: 'shell', command: `login ${PASSWORD}` })).toMatchObject({ code: 'VAULT_REQUIRED' });
    await ok('TerminalExecute', { session_id: 'shell', command: `login ${PASSWORD}`, vault: 'Work' });
    expect(questions.map((q) => [q.kind, q.vault])).toEqual([['always_ask', { id: work.getFilePath(), name: 'Work' }]]);
    expect(state.typed).toEqual([{ session: 'shell', text: 'login work-pass-value' }]);
  });

  it('a session of no vault runs a command with no secret in it without naming a vault', async () => {
    state.openTerminal('shell', null, null);
    await ok('TerminalExecute', { session_id: 'shell', command: 'uptime' });
    expect(state.typed).toEqual([{ session: 'shell', text: 'uptime' }]);
  });
});

describe('session requests act in the session\'s own vault', () => {
  it('a vault that is not the session\'s is refused on a request that types no secret', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    const wrong = {
      code: 'WRONG_VAULT',
      message: 'Session s-work was opened from the vault "Work" (id lin-work), not from "Clinic". Name the vault the session came from.',
    };
    expect(await refused('TerminalReadScreen', { session_id: 's-work', vault: 'Clinic' })).toEqual(wrong);
    expect(await refused('TerminalExecute', { session_id: 's-work', command: 'uptime', vault: 'Clinic' })).toEqual(wrong);
    expect(await refused('ConnectionClose', { id: 's-work', vault: 'Clinic' })).toEqual(wrong);
    expect(state.typed).toEqual([]);
    await ok('TerminalReadScreen', { session_id: 's-work', vault: 'Work' });
  });

  it('a session of a soft-locked vault is refused with the reason', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    registry.setLockReason(WORK.id, 'open_elsewhere');
    expect(await refused('TerminalReadScreen', { session_id: 's-work' })).toMatchObject({ code: 'VAULT_LOCKED', reason: 'open_elsewhere' });
  });

  it('a session of a vault that is no longer open is refused', async () => {
    state.openTerminal('s-gone', { kind: 'personal', vaultId: 'lin-gone' }, ASSET);
    expect(await refused('TerminalReadScreen', { session_id: 's-gone' })).toMatchObject({ code: 'VAULT_NOT_OPEN' });
  });

  it('what a session shows is scrubbed of every open vault\'s secrets, whichever vault is in front', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    registry.activate(CLINIC.id);
    state.screens.set('s-work', 'a=work-pass-value b=clinic-pass-value');
    const screen = await ok('TerminalReadScreen', { session_id: 's-work' });
    expect(screen.content).not.toMatch(/work-pass-value|clinic-pass-value/);
  });

  it('the approval question for an external agent names the session\'s vault, not the one in front', async () => {
    settings.external_agent_mode = 'ask';
    state.openTerminal('s-work', WORK_REF, ASSET, OTHER_AGENT);
    registry.activate(CLINIC.id);
    await ok('ConnectionClose', { id: 's-work' });
    expect(questions.map((q) => [q.vault, (q.detail as { tool?: string }).tool])).toEqual([[{ id: work.getFilePath(), name: 'Work' }, 'connection_close']]);
  });
});

describe('the open-session list says which vault each session and saved asset is in', () => {
  type Listed = { id: string; entry_id: string | null; status: string; vault?: unknown };
  const row = (c: Listed) => [c.id, c.entry_id, c.status, c.vault ?? null];

  it('names each open session\'s vault, gives a session with no entry no entry, and lists every open vault\'s saved assets', async () => {
    state.openTerminal('s-clinic', CLINIC_REF, ASSET);
    state.openTerminal('shell', null, null);
    state.openTerminal('typed', WORK_REF, null);
    const { connections, skipped_vaults } = await ok('ConnectionList');
    expect((connections as Listed[]).map(row)).toEqual([
      ['s-clinic', ASSET, 'connected', CLINIC],
      ['shell', null, 'connected', null],
      ['typed', null, 'connected', WORK],
      [DESKTOP, DESKTOP, 'disconnected', WORK],
      [WEB, WEB, 'disconnected', WORK],
      [WORK_ONLY, WORK_ONLY, 'disconnected', WORK],
      [ASSET, ASSET, 'disconnected', WORK],
      [DESKTOP, DESKTOP, 'disconnected', CLINIC],
      [WEB, WEB, 'disconnected', CLINIC],
    ]);
    expect(skipped_vaults).toEqual([]);
  });

  it('skips a locked vault\'s saved assets and says so, and still lists its sessions', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    registry.setLockReason(WORK.id, 'open_elsewhere');
    const { connections, skipped_vaults } = await ok('ConnectionList');
    expect((connections as Listed[]).map(row)).toEqual([
      ['s-work', null, 'connected', WORK],
      [DESKTOP, DESKTOP, 'disconnected', CLINIC],
      [WEB, WEB, 'disconnected', CLINIC],
      [ASSET, ASSET, 'disconnected', CLINIC],
    ]);
    expect(skipped_vaults).toEqual([{ id: WORK.id, name: 'Work', reason: 'open_elsewhere' }]);
  });

  it('a list that names a vault lists only that vault\'s sessions and saved assets', async () => {
    state.openTerminal('s-work', WORK_REF, ASSET);
    state.openTerminal('s-clinic', CLINIC_REF, ASSET);
    state.openTerminal('shell', null, null);
    const { connections } = await ok('ConnectionList', { vault: 'Clinic' });
    expect((connections as Listed[]).map(row)).toEqual([
      ['s-clinic', ASSET, 'connected', CLINIC],
      [DESKTOP, DESKTOP, 'disconnected', CLINIC],
      [WEB, WEB, 'disconnected', CLINIC],
    ]);
  });
});
