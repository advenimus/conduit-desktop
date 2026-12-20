import { describe, expect, it } from 'vitest';
import { applyChatEvents, memoryOfferOf, newTranscript, type ChatEvent } from '../chat-events.js';

const run = (events: ChatEvent[]) => applyChatEvents(newTranscript('claude'), events);

describe('the offer to keep memories in a personal vault, in the transcript', () => {
  it('is one card in the chat, open until it is answered', () => {
    const t = run([{ type: 'user_message', text: 'remember I like short answers' }, { type: 'memory_home_offered', id: 'o1' }]);
    expect(t.messages.map((m) => m.role)).toEqual(['user', 'memory_offer']);
    expect(t.messages[1]).toMatchObject({ role: 'memory_offer', offer: 'o1', status: 'open' });
    expect(memoryOfferOf(t)).toEqual({ id: 'o1', status: 'open' });
  });

  it.each(['declined', 'created'] as const)('shows the answer %s on the same card', (answer) => {
    const t = run([{ type: 'memory_home_offered', id: 'o1' }, { type: 'memory_home_answered', id: 'o1', answer }]);
    expect(t.messages).toHaveLength(1);
    expect(memoryOfferOf(t)).toEqual({ id: 'o1', status: answer });
  });

  it('is none when the chat never had one', () => {
    expect(memoryOfferOf(run([{ type: 'user_message', text: 'hi' }]))).toBeNull();
  });

  it('is still found when a rewind put the card in a hidden part', () => {
    const t = run([
      { type: 'user_message', text: 'remember it', id: 'u1' },
      { type: 'memory_home_offered', id: 'o1' },
      { type: 'memory_home_answered', id: 'o1', answer: 'declined' },
      { type: 'rewound', id: 'p1', messageId: 'u1', at: 1 },
    ]);
    expect(t.messages.map((m) => m.role)).toEqual(['part']);
    expect(memoryOfferOf(t)).toEqual({ id: 'o1', status: 'declined' });
  });
});
