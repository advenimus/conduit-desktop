// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const blocker = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('electron', () => ({
  powerSaveBlocker: {
    start: (type: string) => (blocker.calls.push(`start ${type}`), 7),
    stop: (id: number) => void blocker.calls.push(`stop ${id}`),
  },
}));

const { startKeepAwake } = await import('../app-keep-awake.js');

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("the app's keep-awake", () => {
  it('lets go when a reply ends, though the provider marks it over only after telling', async () => {
    const listeners: (() => void)[] = [];
    let working = ['chat-1'];
    const state = { chatHost: { workingChats: () => working }, onChatWorkChanged: (l: () => void) => void listeners.push(l) };
    const stop = startKeepAwake(state as never);
    listeners.forEach((l) => l());
    await tick();
    expect(blocker.calls).toEqual(['start prevent-app-suspension']);
    listeners.forEach((l) => l());
    working = [];
    await tick();
    expect(blocker.calls).toEqual(['start prevent-app-suspension', 'stop 7']);
    stop();
    expect(blocker.calls).toHaveLength(2);
  });
});
