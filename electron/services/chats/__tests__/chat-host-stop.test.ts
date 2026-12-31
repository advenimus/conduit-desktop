// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import { applyChatEvents, newTranscript, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';

class FakeChat implements ProviderChat {
  running = false;
  interrupted = 0;
  /** What the provider says once it is stopped. */
  onStop: ChatEvent = { type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply', detail: 'aborted' };
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.running = true;
    this.emit({ type: 'user_message', text });
  }
  async interrupt() {
    this.interrupted += 1;
    if (!this.running) return;
    this.running = false;
    this.emit(this.onStop);
  }
  close() {}
}

function host() {
  const published: ChatEventEnvelope[] = [];
  const made: FakeChat[] = [];
  const h = new ChatHost(
    { claude: (_id, emit) => { const c = new FakeChat(emit); made.push(c); return c; } },
    (envelope) => published.push(envelope),
    () => 'chat-1',
  );
  const events = () => published.map((p) => p.event);
  return { h, made, events };
}

describe('stopping a reply', () => {
  it('ends the turn as done and says Stopped, whatever the provider reports for an aborted turn', async () => {
    const { h, events } = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('Run the long job'));
    await h.interrupt(chatId);
    expect(events().slice(1)).toEqual([{ type: 'turn_ended', outcome: 'done' }, { type: 'notice', text: 'Stopped' }]);
    const transcript = applyChatEvents(newTranscript('claude'), events());
    expect(transcript.running).toBe(false);
    expect(transcript.messages.map((m) => m.role)).toEqual(['user', 'note']);
  });

  it('says Stopped when the provider reports the aborted turn as finished', async () => {
    const { h, made, events } = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('Run the long job'));
    made[0].onStop = { type: 'turn_ended', outcome: 'done' };
    await h.interrupt(chatId);
    expect(events().slice(1)).toEqual([{ type: 'turn_ended', outcome: 'done' }, { type: 'notice', text: 'Stopped' }]);
  });

  it('leaves the chat ready for the next message, which runs and ends as any other', async () => {
    const { h, made, events } = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('one'));
    await h.interrupt(chatId);
    await h.send(chatId, h.typed('two'));
    made[0].running = false;
    made[0].emit({ type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply' });
    expect(events().at(-1)).toEqual({ type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply' });
    expect(events().filter((e) => e.type === 'notice')).toHaveLength(1);
  });

  it('does nothing to a chat with no reply running, and the next failure is not called a stop', async () => {
    const { h, made, events } = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('one'));
    made[0].running = false;
    made[0].emit({ type: 'turn_ended', outcome: 'done' });
    await h.interrupt(chatId);
    await h.send(chatId, h.typed('two'));
    made[0].running = false;
    made[0].emit({ type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply' });
    expect(events().some((e) => e.type === 'notice')).toBe(false);
    expect(events().at(-1)).toMatchObject({ type: 'turn_ended', outcome: 'error' });
  });
});
