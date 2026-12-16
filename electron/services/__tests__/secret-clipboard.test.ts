// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ clipboard: {}, ClipboardItem: class {} }));

import type { SecretClipboardPort } from '../secret-clipboard.js';

const { concealedMarkers, createSecretClipboard, SECRET_CLIPBOARD_CLEAR_MS } = await import('../secret-clipboard.js');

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
