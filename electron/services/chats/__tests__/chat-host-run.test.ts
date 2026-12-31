// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import { applyChatEvents, newTranscript } from '../chat-events.js';

class FakeChat implements ProviderChat {
  running = false;
  sent: string[] = [];
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.emit({ type: 'user_message', text });
  }
  async interrupt() {}
  close() {}
}

function host() {
  const published: ChatEventEnvelope[] = [];
  const made: FakeChat[] = [];
  const factory = (_id: string, emit: (e: ChatEvent) => void) => {
    const chat = new FakeChat(emit);
    made.push(chat);
    return chat;
  };
  const h = new ChatHost({ claude: factory }, (envelope) => published.push(envelope), () => 'chat-1');
  return { h, published, made };
}

const RUN = { scheduleId: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11', due: 1_800_000_000_000 };

describe('a run of a scheduled chat', () => {
  it('is a normal chat whose first event names the scheduled chat and the run time', async () => {
    const { h, published } = host();
    const chatId = h.start('claude', { run: RUN, context: { kind: 'scheduled', name: 'Backup check' } });
    expect(published).toEqual([]);
    await h.send(chatId, h.typed('Check the backups.'));
    expect(published[0]).toEqual({ chatId, event: { type: 'scheduled_run', schedule_id: RUN.scheduleId, due: RUN.due } });
  });

  it('tells the agent it runs on a timer, and shows the user the instructions labelled as a scheduled run', async () => {
    const { h, published, made } = host();
    const chatId = h.start('claude', { run: RUN, context: { kind: 'scheduled', name: 'Backup check' } });
    await h.send(chatId, h.typed('Check the backups.'));
    expect(made[0].sent[0]).toContain('scheduled chat "Backup check"');
    expect(made[0].sent[0]).toContain('Check the backups.');
    const shown = published.find((p) => p.event.type === 'user_message')?.event;
    expect(shown).toEqual({ type: 'user_message', text: 'Check the backups.', context: 'Scheduled run of Backup check' });
  });

  it('records that a run started late, and an on-time run records nothing more', async () => {
    const { h, published } = host();
    const late = h.start('claude', { run: { ...RUN, late: true } });
    await h.send(late, h.typed('Check the backups.'));
    const onTime = h.start('claude', { run: { ...RUN, late: false } });
    await h.send(onTime, h.typed('Check the backups.'));
    expect(published.filter((p) => p.event.type === 'scheduled_run').map((p) => p.event)).toEqual([
      { type: 'scheduled_run', schedule_id: RUN.scheduleId, due: RUN.due, late: true },
      { type: 'scheduled_run', schedule_id: RUN.scheduleId, due: RUN.due },
    ]);
  });

  it('a late run shows a note that it ran late, above its first message', async () => {
    const { h, published } = host();
    const chatId = h.start('claude', { run: { ...RUN, late: true }, context: { kind: 'scheduled', name: 'Backup check' } });
    await h.send(chatId, h.typed('Check the backups.'));
    const { messages } = applyChatEvents(newTranscript('claude'), published.map((p) => p.event));
    expect(messages.map((m) => m.role)).toEqual(['note', 'user']);
    expect(messages[0]).toMatchObject({ role: 'note', tone: 'info' });
    expect(messages[0].role === 'note' && messages[0].text).toMatch(/^Ran late\. This run was due .+\. Missed run times run once, not once each\.$/);
  });

  it('changes nothing an on-time chat shows', async () => {
    const { h, published } = host();
    const chatId = h.start('claude', { run: RUN, context: { kind: 'scheduled', name: 'Backup check' } });
    await h.send(chatId, h.typed('Check the backups.'));
    const run = applyChatEvents(newTranscript('claude'), published.map((p) => p.event));
    const plain = applyChatEvents(newTranscript('claude'), published.filter((p) => p.event.type !== 'scheduled_run').map((p) => p.event));
    expect(run).toEqual(plain);
  });
});

describe('waiting for a chat to say its first thing', () => {
  it('settles when the first event is published, not before, and at once for a chat that has', async () => {
    const { h, published } = host();
    const chatId = h.start('claude');
    let settled = false;
    const waited = h.firstEvent(chatId).then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(published).toEqual([]);
    await h.send(chatId, h.typed('Check the backups.'));
    await waited;
    expect(published.length).toBeGreaterThan(0);
    await expect(h.firstEvent(chatId)).resolves.toBeUndefined();
  });

  it('settles when the chat is closed before it said anything, and for a chat that does not exist', async () => {
    const { h, published } = host();
    const chatId = h.start('claude');
    const waited = h.firstEvent(chatId);
    h.close(chatId);
    await waited;
    expect(published).toEqual([]);
    await expect(h.firstEvent('no-such-chat')).resolves.toBeUndefined();
  });
});
