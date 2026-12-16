import { expect, vi } from 'vitest';

/** A chat's send settles once the provider took the message; these wait for the reply it started to end. */
export async function replyEnded(running: () => boolean): Promise<void> {
  await vi.waitFor(() => expect(running()).toBe(false), { timeout: 10_000, interval: 10 });
}

export async function replied(chat: { send(text: string): Promise<void>; readonly running: boolean }, text: string): Promise<void> {
  await chat.send(text);
  await replyEnded(() => chat.running);
}
