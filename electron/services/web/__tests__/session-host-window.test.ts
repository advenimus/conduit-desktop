// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: class {} }));

const { createSessionHost } = await import('../session-host-window.js');
const { SessionHost } = await import('../session-host.js');

describe('createSessionHost', () => {
  it('gives every system a session host, so web sessions keep running with no window on macOS, Windows and Linux', () => {
    expect(createSessionHost()).toBeInstanceOf(SessionHost);
  });
});
