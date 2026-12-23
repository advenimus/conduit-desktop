import { describe, expect, it, vi } from 'vitest';
import { createQuitGuard } from '../quit-guard.js';

function setup(over: Partial<Parameters<typeof createQuitGuard>[0]> = {}) {
  const confirm = vi.fn(async (_line: string) => true);
  const quit = vi.fn();
  const guard = createQuitGuard({ quitLine: () => 'Stops 2 running chats.', confirm, isQuitting: () => false, quit, ...over });
  const event = () => ({ preventDefault: vi.fn() });
  return { guard, confirm, quit, event };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('quitting with chats running', () => {
  it('quits at once when nothing runs', () => {
    const { guard, confirm, event } = setup({ quitLine: () => null });
    const e = event();
    expect(guard.hold(e)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('holds the quit and asks with the same line the tray shows', () => {
    const { guard, confirm, event } = setup();
    const e = event();
    expect(guard.hold(e)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith('Stops 2 running chats.');
  });

  it('quits again after the user says yes, and that second quit is not held', async () => {
    const { guard, quit, event } = setup();
    guard.hold(event());
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(guard.hold(event())).toBe(false);
  });

  it('stays running when the user says no, and asks again at the next quit', async () => {
    const confirm = vi.fn(async () => false);
    const { guard, quit, event } = setup({ confirm });
    guard.hold(event());
    await settle();
    expect(quit).not.toHaveBeenCalled();
    expect(guard.hold(event())).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('asks once when quit is asked for again while the question is open', async () => {
    let answer: (v: boolean) => void = () => {};
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const { guard, quit, event } = setup({ confirm });
    const second = event();
    guard.hold(event());
    expect(guard.hold(second)).toBe(true);
    expect(second.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);
    answer(true);
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('does not hold a quit the app already started on purpose', () => {
    const { guard, confirm, event } = setup({ isQuitting: () => true });
    expect(guard.hold(event())).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('does not hold a quit once the system ends the session', () => {
    const { guard, confirm, event } = setup();
    guard.allowQuit();
    expect(guard.hold(event())).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('stays running and logs when the question cannot be shown', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const confirm = vi.fn(async () => {
      throw new Error('no window');
    });
    const { guard, quit, event } = setup({ confirm });
    guard.hold(event());
    await settle();
    expect(quit).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('tells the app the quit did not go ahead when the user says no, so a relaunch asked for is dropped', async () => {
    const declined = vi.fn();
    const { guard, event } = setup({ confirm: vi.fn(async () => false), declined });
    guard.hold(event());
    await settle();
    expect(declined).toHaveBeenCalledTimes(1);
  });

  it('does not tell the app the quit was declined when the user says yes', async () => {
    const declined = vi.fn();
    const { guard, event } = setup({ declined });
    guard.hold(event());
    await settle();
    expect(declined).not.toHaveBeenCalled();
  });

  it('tells the app the quit did not go ahead when the question cannot be shown', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const declined = vi.fn();
    const { guard, event } = setup({ confirm: vi.fn(async () => { throw new Error('no window'); }), declined });
    guard.hold(event());
    await settle();
    expect(declined).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
