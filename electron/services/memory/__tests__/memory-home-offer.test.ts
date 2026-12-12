// @vitest-environment node
// The offer to keep memories about the user in a small personal vault (spec M4.9): one card per
// chat, held saves that land when the vault is made, and no more cards after Not now.
import { describe, expect, it } from 'vitest';
import type { ChatEvent } from '../../chats/chat-events.js';
import { HomeOffers, HOME_OFFER_NAME, noHomeRefusal, type OfferPast, type WaitingSave } from '../memory-home-offer.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const waiting = (text: string): WaitingSave => ({ input: { text, about: 'you' }, editor: claude });

function offers(past: OfferPast | null = null) {
  const events: { chatId: string; event: ChatEvent }[] = [];
  let n = 0;
  const subject = new HomeOffers({ note: (chatId, event) => events.push({ chatId, event }), past: () => past, newId: () => `offer-${++n}` });
  return { subject, events, types: () => events.map((e) => e.event.type) };
}

describe('the offer card', () => {
  it('is named My memories', () => {
    expect(HOME_OFFER_NAME).toBe('My memories');
  });

  it('is put in the chat on the first save with no home, once', () => {
    const { subject, events } = offers();

    expect(subject.refused('chat-1', waiting('I like short answers'))).toBe('asked');
    expect(subject.refused('chat-1', waiting('I use tabs'))).toBe('waiting');

    expect(events).toEqual([{ chatId: 'chat-1', event: { type: 'memory_home_offered', id: 'offer-1' } }]);
  });

  it('is put in each chat that needs it', () => {
    const { subject, events } = offers();
    subject.refused('chat-1', waiting('a'));
    expect(subject.refused('chat-2', waiting('b'))).toBe('asked');
    expect(events.map((e) => e.chatId)).toEqual(['chat-1', 'chat-2']);
  });

  it('stops for the rest of the chat after Not now, and holds nothing', () => {
    const { subject, events } = offers();
    subject.refused('chat-1', waiting('a'));

    subject.decline('chat-1', 'offer-1');

    expect(events[1]).toEqual({ chatId: 'chat-1', event: { type: 'memory_home_answered', id: 'offer-1', answer: 'declined' } });
    expect(subject.refused('chat-1', waiting('b'))).toBe('closed');
    expect(events).toHaveLength(2);
    expect(subject.refused('chat-2', waiting('c'))).toBe('asked');
  });

  it('keeps to what the saved chat says after a restart: Not now stays, an open card is not shown twice', () => {
    expect(offers({ id: 'offer-9', status: 'declined' }).subject.refused('chat-1', waiting('a'))).toBe('closed');

    const open = offers({ id: 'offer-9', status: 'open' });
    expect(open.subject.refused('chat-1', waiting('a'))).toBe('waiting');
    expect(open.events).toEqual([]);
  });

  it('refuses an answer to a card the chat does not hold or has answered', () => {
    const { subject } = offers();
    expect(() => subject.decline('chat-1', 'nope')).toThrow('That offer is not in this chat any more.');
    subject.refused('chat-1', waiting('a'));
    subject.decline('chat-1', 'offer-1');
    expect(() => subject.decline('chat-1', 'offer-1')).toThrow('already answered');
    expect(() => subject.created('chat-1', 'offer-1', { home: () => undefined, land: () => undefined })).toThrow('already answered');
  });
});

describe('the saves held for the new vault', () => {
  it('land in the order the agent asked, once the vault is the home', () => {
    const { subject, events } = offers();
    subject.refused('chat-1', waiting('first'));
    subject.refused('chat-1', waiting('second'));
    const landed: string[] = [];

    subject.created('chat-1', 'offer-1', { home: () => undefined, land: (w) => landed.push(w.input.text) });

    expect(landed).toEqual(['first', 'second']);
    expect(events[1]!.event).toEqual({ type: 'memory_home_answered', id: 'offer-1', answer: 'created' });
    expect(subject.refused('chat-1', waiting('later'))).toBe('closed');
  });

  it('are not kept past a handful, and the agent is told the rest were not kept', () => {
    const { subject } = offers();
    const answers = Array.from({ length: 7 }, (_, i) => subject.refused('chat-1', waiting(`m${i}`)));
    expect(answers).toEqual(['asked', 'waiting', 'waiting', 'waiting', 'waiting', 'closed', 'closed']);
    const landed: string[] = [];
    subject.created('chat-1', 'offer-1', { home: () => undefined, land: (w) => landed.push(w.input.text) });
    expect(landed).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
  });

  it('are not lost when the vault is made after a restart: the card then only makes the vault', () => {
    const { subject, events } = offers({ id: 'offer-9', status: 'open' });
    const landed: string[] = [];
    subject.created('chat-1', 'offer-9', { home: () => undefined, land: (w) => landed.push(w.input.text) });
    expect(landed).toEqual([]);
    expect(events.map((e) => e.event)).toEqual([{ type: 'memory_home_answered', id: 'offer-9', answer: 'created' }]);
  });

  it('go on landing when one of them fails', () => {
    const { subject } = offers();
    subject.refused('chat-1', waiting('first'));
    subject.refused('chat-1', waiting('second'));
    const landed: string[] = [];
    const failed: string[] = [];

    subject.created('chat-1', 'offer-1', {
      home: () => undefined,
      land: (w) => {
        if (w.input.text === 'first') throw new Error('no');
        landed.push(w.input.text);
      },
      failed: (w, e) => failed.push(`${w.input.text}: ${(e as Error).message}`),
    });

    expect(landed).toEqual(['second']);
    expect(failed).toEqual(['first: no']);
  });
});

describe('making the vault the home', () => {
  it('happens before any held save lands, and not at all for a card that is gone or answered', () => {
    const { subject } = offers();
    subject.refused('chat-1', waiting('first'));
    const order: string[] = [];

    expect(() => subject.created('chat-1', 'nope', { home: () => order.push('home'), land: () => order.push('land') })).toThrow('not in this chat');
    subject.created('chat-1', 'offer-1', { home: () => order.push('home'), land: () => order.push('land') });
    expect(() => subject.created('chat-1', 'offer-1', { home: () => order.push('home'), land: () => order.push('land') })).toThrow('already answered');

    expect(order).toEqual(['home', 'land']);
  });

  it('leaves the card open when the home cannot be set', () => {
    const { subject, events } = offers();
    subject.refused('chat-1', waiting('first'));

    expect(() => subject.created('chat-1', 'offer-1', { home: () => { throw new Error('That vault is not open.'); }, land: () => undefined })).toThrow('That vault is not open.');

    expect(events.map((e) => e.event.type)).toEqual(['memory_home_offered']);
    expect(subject.refused('chat-1', waiting('second'))).toBe('waiting');
  });
});

describe('what the agent is told', () => {
  it('says once that it cannot keep memories, and that Conduit has asked the user, while a card waits', () => {
    for (const status of ['asked', 'waiting'] as const) {
      const refusal = noHomeRefusal(status);
      expect(refusal.code).toBe('NO_MEMORY_HOME');
      expect(refusal.message).toContain("Tell the user once in this chat that you can't keep memories about them");
      expect(refusal.message).toContain('Conduit has asked the user');
    }
  });

  it('does not promise the memory when no card holds it', () => {
    const refusal = noHomeRefusal('closed');
    expect(refusal.message).toContain("Tell the user once in this chat that you can't keep memories about them");
    expect(refusal.message).not.toContain('Conduit has asked');
  });
});
