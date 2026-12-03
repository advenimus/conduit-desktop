// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { WindowIntent } from '../window-intent.js';

describe('what the window shows when the tray or a notification opens it', () => {
  it('is taken once by the window, which may load after it was asked for', () => {
    const intent = new WindowIntent();
    expect(intent.take()).toBeNull();
    intent.set({ kind: 'chat', chatId: 'c1' });
    expect(intent.take()).toEqual({ kind: 'chat', chatId: 'c1' });
    expect(intent.take()).toBeNull();
  });

  it('keeps only the latest ask', () => {
    const intent = new WindowIntent();
    intent.set({ kind: 'chat', chatId: 'c1' });
    intent.set({ kind: 'needs_you' });
    expect(intent.take()).toEqual({ kind: 'needs_you' });
  });
});
