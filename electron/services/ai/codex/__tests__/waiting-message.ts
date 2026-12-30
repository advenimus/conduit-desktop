import type { ChatEvent } from '../../../chats/chat-events.js';
import type { Handover } from '../../../chats/chat-host.js';

/** What waits in a chat as the chat host offers it: one message at a time, shown in `events` once read. */
export function waitingMessage(events: ChatEvent[] = [], settled: (outcome: string) => void = () => {}) {
  const id = '7c0f3a52-9d1e-4b86-a4f7-2e5b8c9d0a13';
  const outcomes: string[] = [];
  let text: string | null = null;
  const settle = (outcome: string) => {
    outcomes.push(outcome);
    settled(outcome);
  };
  const beginHandover = (): Handover | null => {
    if (text === null) return null;
    const handed = text;
    text = null;
    return {
      id,
      text: handed,
      read: () => {
        settle('read');
        events.push({ type: 'user_message', text: handed, midReply: true });
      },
      notRead: () => settle('notRead'),
      unsure: () => settle('unsure'),
    };
  };
  return { id, outcomes, beginHandover, add: (words: string) => (text = words) };
}
