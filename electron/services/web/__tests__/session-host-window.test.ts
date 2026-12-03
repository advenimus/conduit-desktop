// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: class {} }));

const { createSessionHost } = await import('../session-host-window.js');

describe('createSessionHost', () => {
  it('gives macOS a session host', () => {
    expect(createSessionHost('darwin')).not.toBeNull();
  });

  it('gives Windows and Linux none, so views off screen stay in no window as before', () => {
    expect(createSessionHost('win32')).toBeNull();
    expect(createSessionHost('linux')).toBeNull();
  });
});
