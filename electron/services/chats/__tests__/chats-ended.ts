import { vi } from 'vitest';
import type { ChatEventEnvelope } from '../chat-events.js';
import type { ChatHost } from '../chat-host.js';

/**
 * The Agent SDK ends a closed Claude process within 7 s: 2 s for it to stop on its own, then 5 s
 * after SIGTERM before SIGKILL.
 */
const CLAUDE_EXIT_MS = 10_000;

/**
 * Closes every chat of the host and settles once each one said it ended. A Claude chat says so only
 * after its process exited, so the provider stand-in's folder can go then.
 */
export async function closeAllAndWait(host: ChatHost, published: readonly ChatEventEnvelope[]): Promise<void> {
  host.closeAll();
  await vi.waitUntil(
    () => {
      const chatIds = new Set(published.map((p) => p.chatId));
      return [...chatIds].every((id) => published.some((p) => p.chatId === id && p.event.type === 'ended'));
    },
    { timeout: CLAUDE_EXIT_MS, interval: 10 },
  );
}
