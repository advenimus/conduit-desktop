// @vitest-environment node
/** A vault that locks while an agent's session of it is still connecting: the session closes, and nothing records or shows it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const shown = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: shown } }) }) } }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined }));

const { openRdpSession, openSshSession, openVncSession } = await import('../open-session.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');

const origin = { vault: { kind: 'personal' as const, vaultId: 'lab' }, entryId: 'e1', openedBy: MANUAL };
const checkIdentity = async () => ({ trusted: true as const });
const at = { host: '10.0.0.5', port: 22, name: 'web-01', origin, checkIdentity };

function appState() {
  let answer = () => {};
  const server = new Promise<void>((resolve) => { answer = resolve; });
  const vault = { kind: 'personal', lockReason: null, vault: { isUnlocked: () => true } };
  const open = new Map([['lab', vault]]);
  const closed = vi.fn();
  const size = { getDimensions: () => ({ width: 4, height: 3 }) };
  const state = {
    openVaults: { get: (id: string) => open.get(id) ?? null },
    mcpConnections: new SessionRegistry(),
    terminalManager: { createSshSession: () => server.then(() => 'ssh-1'), startReading: vi.fn(), close: closed },
    rdpManager: { create: () => ({ connect: () => server, ...size }), remove: closed },
    vncManager: { create: async () => undefined, connect: () => server, disconnect: closed, getOrThrow: () => size },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- only the managers these paths use
  return { state: state as any, closed, answer: () => answer(), lock: () => open.delete('lab') };
}

type App = ReturnType<typeof appState>;
const WAYS: [string, (app: App) => Promise<unknown>][] = [
  ['SSH', ({ state }) => openSshSession(state, { ...at, auth: { type: 'password', username: 'u', password: 'p' } })],
  ['RDP', ({ state }) => openRdpSession(state, { ...at, config: { host: at.host, port: 3389 } as never })],
  ['VNC', ({ state }) => openVncSession(state, at)],
];

beforeEach(() => shown.mockClear());

describe.each(WAYS)("an agent's %s session", (_kind, open) => {
  it('closes when its vault locked while it connected', async () => {
    const app = appState();
    const opening = open(app);
    app.lock();
    app.answer();
    await expect(opening).rejects.toThrow('locked while this was connecting');
    expect(app.closed).toHaveBeenCalledOnce();
    expect(app.state.mcpConnections.size).toBe(0);
    expect(shown).not.toHaveBeenCalled();
  });

  it('opens when its vault stayed open', async () => {
    const app = appState();
    const opening = open(app);
    app.answer();
    await opening;
    expect(app.closed).not.toHaveBeenCalled();
    expect(app.state.mcpConnections.size).toBe(1);
    expect(shown).toHaveBeenCalledOnce();
  });
});
