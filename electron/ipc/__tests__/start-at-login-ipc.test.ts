// @vitest-environment node
// Settings, General, Start at login reads and writes the system entry the tray's switch uses.
import { describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => unknown>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => unknown) => handlers.set(channel, fn) },
}));

const { registerStartAtLoginHandlers } = await import('../start-at-login.js');

function fakeLogin(on = false) {
  const state = { on };
  return { state, login: { isOn: () => state.on, set: vi.fn((next: boolean) => { state.on = next; }) } };
}

describe('start_at_login handlers', () => {
  it('reports whether Conduit starts at login', async () => {
    const { login } = fakeLogin(true);
    registerStartAtLoginHandlers(login, () => {});
    expect(await handlers.get('start_at_login_get')!(null)).toBe(true);
  });

  it('turns it on and off, tells the tray, and answers with what the system now says', async () => {
    const { login, state } = fakeLogin(false);
    const changed = vi.fn();
    registerStartAtLoginHandlers(login, changed);
    expect(await handlers.get('start_at_login_set')!(null, { on: true })).toBe(true);
    expect(state.on).toBe(true);
    expect(await handlers.get('start_at_login_set')!(null, { on: false })).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('answers with the system state, not the request, when the system keeps the old value', async () => {
    const login = { isOn: () => false, set: vi.fn() };
    registerStartAtLoginHandlers(login, () => {});
    expect(await handlers.get('start_at_login_set')!(null, { on: true })).toBe(false);
  });

  it('refuses a value that is not true or false, and passes on a failure to change it', async () => {
    const { login } = fakeLogin();
    registerStartAtLoginHandlers(login, () => {});
    expect(() => handlers.get('start_at_login_set')!(null, { on: 'yes' })).toThrow('Invalid start at login value');
    login.set.mockImplementation(() => {
      throw new Error('EACCES');
    });
    expect(() => handlers.get('start_at_login_set')!(null, { on: true })).toThrow('EACCES');
  });
});
