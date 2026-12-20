// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ clipboard: {}, ClipboardItem: class {} }));

import type { SecretClipboardPort } from '../secret-clipboard.js';

const { concealedMarkers, createSecretClipboard, QUIT_CLEAR_CAP_MS, SECRET_CLIPBOARD_CLEAR_MS } = await import('../secret-clipboard.js');

function fakeClipboard() {
  const state = { text: '', items: null as Record<string, unknown> | null, cleared: 0 };
  const port: SecretClipboardPort = {
    write: async (items) => {
      state.items = items;
      state.text = items['text/plain'] as string;
    },
    readText: async () => state.text,
    clear: () => {
      state.text = '';
      state.items = null;
      state.cleared++;
    },
  };
  return { state, port };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('copying a secret', () => {
  it('clears it after 90 seconds while the clipboard still holds it', async () => {
    const { state, port } = fakeClipboard();
    await createSecretClipboard(port, 'darwin').copy('hunter2');
    expect(state.text).toBe('hunter2');
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_CLEAR_MS - 1);
    expect(state.text).toBe('hunter2');
    await vi.advanceTimersByTimeAsync(1);
    expect(state.text).toBe('');
    expect(SECRET_CLIPBOARD_CLEAR_MS).toBe(90_000);
  });

  it('leaves alone what the user copied since', async () => {
    const { state, port } = fakeClipboard();
    await createSecretClipboard(port, 'darwin').copy('hunter2');
    state.text = 'a note the user copied';
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_CLEAR_MS);
    expect(state.text).toBe('a note the user copied');
    expect(state.cleared).toBe(0);
  });

  it('a second copy restarts the time and the first is not cleared early', async () => {
    const { state, port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.copy('first');
    await vi.advanceTimersByTimeAsync(60_000);
    await clip.copy('second');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.text).toBe('second');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state.text).toBe('');
  });

  it('marks the copy as concealed for clipboard history tools', async () => {
    const { state, port } = fakeClipboard();
    await createSecretClipboard(port, 'darwin').copy('hunter2');
    expect(Object.keys(state.items!)).toEqual([
      'text/plain',
      'electron application/osclipboard;format="org.nspasteboard.ConcealedType"',
      'electron application/osclipboard;format="org.nspasteboard.TransientType"',
    ]);
  });

  it('uses each platform\'s own markers', () => {
    expect(Object.keys(concealedMarkers('win32'))).toEqual([
      'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"',
      'electron application/osclipboard;format="CanIncludeInClipboardHistory"',
      'electron application/osclipboard;format="CanUploadToCloudClipboard"',
    ]);
    expect(concealedMarkers('linux')).toEqual({ 'electron application/osclipboard;format="x-kde-passwordManagerHint"': 'secret' });
  });

  it('rejects when the copy fails, and sets no clear', async () => {
    const { state, port } = fakeClipboard();
    port.write = async () => {
      throw new Error('clipboard busy');
    };
    await expect(createSecretClipboard(port, 'darwin').copy('hunter2')).rejects.toThrow('clipboard busy');
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_CLEAR_MS);
    expect(state.cleared).toBe(0);
  });
});

describe('a copied secret when a vault locks', () => {
  it('is cleared at once while the clipboard still holds it', async () => {
    const { state, port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.copy('hunter2');
    await clip.clearHeld();
    expect(state.text).toBe('');
    expect(state.cleared).toBe(1);
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_CLEAR_MS);
    expect(state.cleared).toBe(1);
  });

  it('leaves alone what the user copied since, and nothing when no secret was copied', async () => {
    const { state, port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.clearHeld();
    await clip.copy('hunter2');
    state.text = 'a note the user copied';
    await clip.clearHeld();
    expect(state.text).toBe('a note the user copied');
    expect(state.cleared).toBe(0);
  });
});

describe('a copied secret when the app quits', () => {
  const quitEvent = () => ({ prevented: 0, preventDefault() { this.prevented += 1; } });

  it('holds the quit, clears the secret while the clipboard still holds it, then quits', async () => {
    const { state, port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.copy('hunter2');
    const quit = vi.fn();
    const event = quitEvent();
    expect(clip.beforeQuit(event, quit)).toBe(true);
    expect(event.prevented).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.text).toBe('');
    expect(quit).toHaveBeenCalledTimes(1);
    const again = quitEvent();
    expect(clip.beforeQuit(again, quit)).toBe(false);
    expect(again.prevented).toBe(0);
  });

  it('quits without clearing what the user copied since', async () => {
    const { state, port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.copy('hunter2');
    state.text = 'a note the user copied';
    const quit = vi.fn();
    expect(clip.beforeQuit(quitEvent(), quit)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.text).toBe('a note the user copied');
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('does not hold a quit when no copied secret may be on the clipboard', async () => {
    const { port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    const event = quitEvent();
    expect(clip.beforeQuit(event, vi.fn())).toBe(false);
    await clip.copy('hunter2');
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_CLEAR_MS);
    expect(clip.beforeQuit(event, vi.fn())).toBe(false);
    expect(event.prevented).toBe(0);
  });

  it('quits anyway when reading the clipboard stalls', async () => {
    const { port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.copy('hunter2');
    port.readText = () => new Promise<string>(() => {});
    const quit = vi.fn();
    expect(clip.beforeQuit(quitEvent(), quit)).toBe(true);
    await vi.advanceTimersByTimeAsync(QUIT_CLEAR_CAP_MS - 1);
    expect(quit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('holds a second quit that comes while it clears, and quits once', async () => {
    const { port } = fakeClipboard();
    const clip = createSecretClipboard(port, 'darwin');
    await clip.copy('hunter2');
    let release: (text: string) => void = () => {};
    port.readText = () => new Promise<string>((resolve) => { release = resolve; });
    const quit = vi.fn();
    expect(clip.beforeQuit(quitEvent(), quit)).toBe(true);
    expect(clip.beforeQuit(quitEvent(), quit)).toBe(true);
    release('hunter2');
    await vi.advanceTimersByTimeAsync(0);
    expect(quit).toHaveBeenCalledTimes(1);
  });
});
