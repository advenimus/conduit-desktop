// @vitest-environment node
// On the socket: RDP types a text letter by letter, so an agent's other input waits until all of it is typed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings: Record<string, unknown> = {};

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => settings.full_auto_allowed === true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { MANUAL, SessionRegistry } = await import('../../services/session-record.js');
const { sendText } = await import('../../services/rdp/input.js');

const AGENT = { id: 'agent-a', pid: process.pid, client: 'claude-code' };
const RDP = 'rdp-1';
const OTHER_RDP = 'rdp-2';
const LEFT_SHIFT = 0x2a;

/** A Windows desktop on the far side that writes down what reaches it, in order. */
function desktop() {
  const reached: string[] = [];
  let connected = true;
  return {
    reached,
    disconnect: () => void (connected = false),
    isConnected: () => connected,
    typeText: async (text: string, delayMs: number) => {
      const letters = [...text];
      await sendText({ sendKeyEventScancode: (code, isPressed) => void (isPressed && code !== LEFT_SHIFT && reached.push(letters.shift() ?? '?')) }, text, delayMs);
    },
    sendKey: (key: string) => void reached.push(`<${key}>`),
    keyDown: (key: string) => void reached.push(`<${key} down>`),
    keyUp: (key: string) => void reached.push(`<${key} up>`),
    mouseClick: () => void reached.push('<click>'),
    mouseDrag: () => void reached.push('<drag>'),
  };
}

function fakeState() {
  const desktops = new Map([[RDP, desktop()], [OTHER_RDP, desktop()]]);
  const mcpConnections = new SessionRegistry();
  for (const session_id of desktops.keys()) {
    mcpConnections.register({ session_id, name: session_id, connection_type: 'rdp', host: null, port: null, status: 'connected', created_at: Date.now(), origin: { vault: null, entryId: null, openedBy: MANUAL } });
  }
  const vault = { isUnlocked: () => true, contentStamp: () => null, getEncryptionKey: () => Buffer.alloc(32, 7), listEntries: () => [] };
  return {
    desktops,
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault(vault),
    mcpConnections,
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isFullScreen: () => false },
    rdpManager: { get: (id: string) => desktops.get(id) },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
    sessionDrivers: { isTakenOver: () => false },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

const call = (type: string, payload: Record<string, unknown>) =>
  handleRequest({ type, payload: { connection_id: RDP, ...payload }, agent: AGENT }, state as unknown as State);
const reached = (id = RDP) => state.desktops.get(id)!.reached.join('');
const underWay = () => vi.waitFor(() => expect(reached().length).toBeGreaterThanOrEqual(3), { interval: 1 });

beforeEach(() => {
  resetSessionClaimsForTest();
  Object.assign(settings, { allow_external_agents: true, full_auto_allowed: true, external_agent_mode: 'full_auto' });
  state = fakeState();
});

afterEach(() => state.approvalQueue.denyAll(null));

describe('input an agent sends while its text is still being typed into a remote desktop', () => {
  it.each([
    ['an Enter', 'RdpSendKey', { key: 'Enter' }, '<Enter>'],
    ['a key that goes down', 'RdpSendKey', { key: 'Enter', action: 'down' }, '<Enter down>'],
    ['more text', 'RdpType', { text: 'xyz' }, 'xyz'],
    ['a click', 'RdpClick', { x: 5, y: 5, button: 'left', double_click: false }, '<click>'],
    ['a drag', 'RdpMouseDrag', { from_x: 1, from_y: 1, to_x: 5, to_y: 5, button: 'left' }, '<drag>'],
  ])('goes out after the whole text: %s', async (_name, type, payload, mark) => {
    const typing = call('RdpType', { text: 'echo shutdown /r /t 0', delay_ms: 2 });
    await underWay();
    expect((await call(type, payload)).type).toBe('Success');
    expect((await typing).type).toBe('Success');
    expect(reached()).toBe(`echo shutdown /r /t 0${mark}`);
  });

  it('does not wait for another desktop', async () => {
    const typing = call('RdpType', { text: 'echo shutdown /r /t 0', delay_ms: 2 });
    await underWay();
    await call('RdpSendKey', { connection_id: OTHER_RDP, key: 'Enter' });
    expect(reached(OTHER_RDP)).toBe('<Enter>');
    expect(reached().length).toBeLessThan('echo shutdown /r /t 0'.length);
    await typing;
  });

  it('is told that the session is gone when it ended meanwhile', async () => {
    const typing = call('RdpType', { text: 'echo shutdown /r /t 0', delay_ms: 2 });
    await underWay();
    const enter = call('RdpSendKey', { key: 'Enter' });
    await new Promise((resolve) => setImmediate(resolve));
    state.desktops.get(RDP)!.disconnect();
    expect(await enter).toMatchObject({ type: 'Error', payload: { code: 'NOT_CONNECTED' } });
    await typing;
  });
});

describe('a yes given while an agent\'s other input is still on its way to the desktop', () => {
  const nextQuestion = async () => {
    await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1), { interval: 1 });
    return state.approvalQueue.listPending()[0];
  };
  const allow = (question: { request_id: string }) => state.approvalQueue.answer(question.request_id, { choice: 'once' });

  it('covers no Enter after a text that ended meanwhile: the user is asked again', async () => {
    const typing = call('RdpType', { text: 'cd C:\\Data\nDel *.* ', delay_ms: 2 });
    await underWay();
    const enter = call('RdpSendKey', { key: 'Enter' });
    const first = await nextQuestion();
    await typing;
    allow(first);
    await vi.waitFor(() => expect(state.approvalQueue.listPending()[0]?.request_id ?? first.request_id).not.toBe(first.request_id));
    expect(reached()).not.toContain('<Enter>');
    allow(await nextQuestion());
    expect((await enter).type).toBe('Success');
    expect(reached().endsWith('<Enter>')).toBe(true);
  });

  it('sends no Enter behind a click that was still waiting for its turn', async () => {
    const typing = call('RdpType', { text: 'shutdown /r /t 0', delay_ms: 5 });
    await underWay();
    const click = call('RdpClick', { x: 5, y: 5, button: 'left', double_click: false });
    await new Promise((resolve) => setImmediate(resolve));
    const enter = call('RdpSendKey', { key: 'Enter' });
    allow(await nextQuestion());
    expect(await enter).toMatchObject({ type: 'Error', payload: { code: 'COMMAND_CHANGED' } });
    await Promise.all([typing, click]);
    expect(reached()).toBe('shutdown /r /t 0<click>');
    const again = call('RdpSendKey', { key: 'Enter' });
    allow(await nextQuestion());
    expect((await again).type).toBe('Success');
  });
});
