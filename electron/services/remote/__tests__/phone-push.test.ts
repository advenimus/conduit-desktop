// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { phonePushes, type PhonePush } from '../phone-push.js';

const HOST = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

function world(hosts: string[] = [HOST]) {
  const sent: PhonePush[] = [];
  const state = { hosts };
  const pushes = phonePushes({ hostIds: () => state.hosts, send: (p) => void sent.push(p) });
  return { pushes, sent, state };
}

describe('what this computer tells its paired phones by push', () => {
  it('says an agent needs you as each question starts waiting, and that it was answered after', () => {
    const w = world();
    w.pushes.asked('q-1');
    w.pushes.answered('q-1');
    expect(w.sent).toEqual([
      { hostId: HOST, kind: 'needs', requestId: 'q-1' },
      { hostId: HOST, kind: 'answered', requestId: 'q-1' },
    ]);
  });

  it('says nothing of an answer to a question it never told', () => {
    const w = world();
    w.pushes.answered('q-9');
    w.state.hosts = [];
    w.pushes.asked('q-1');
    w.state.hosts = [HOST];
    w.pushes.answered('q-1');
    expect(w.sent).toEqual([]);
  });

  it('tells each host id its phones were paired under', () => {
    const w = world([HOST, 'aaaaaaaa-5a6b-4c7d-8e9f-0a1b2c3d4e5f']);
    w.pushes.asked('q-1');
    expect(w.sent.map((p) => p.hostId)).toEqual([HOST, 'aaaaaaaa-5a6b-4c7d-8e9f-0a1b2c3d4e5f']);
  });

  it('says the agent replied once per message the phone sent, when that turn ends', () => {
    const w = world();
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    expect(w.sent).toEqual([]);
    w.pushes.phoneWrote('c1');
    w.pushes.chatEvent('c2', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'error', message: 'stopped' });
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    expect(w.sent).toEqual([{ hostId: HOST, kind: 'replied', chatId: 'c1' }]);
  });

  it("says the agent is done once, when a scheduled run's own reply ends; later turns in that chat push like any chat", () => {
    const w = world();
    w.pushes.chatEvent('run-1', { type: 'scheduled_run', schedule_id: 's1', due: 1 });
    w.pushes.chatEvent('run-1', { type: 'user_message', id: 'm', text: 'go' } as never);
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.phoneWrote('run-1');
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    expect(w.sent).toEqual([
      { hostId: HOST, kind: 'done', chatId: 'run-1' },
      { hostId: HOST, kind: 'replied', chatId: 'run-1' },
    ]);
  });

  it("says done for each scheduled run's own chat", () => {
    const w = world();
    for (const run of ['run-1', 'run-2']) {
      w.pushes.chatEvent(run, { type: 'scheduled_run', schedule_id: 's1', due: 1 });
      w.pushes.chatEvent(run, { type: 'turn_ended', outcome: 'error', message: 'stopped' });
    }
    expect(w.sent).toEqual([
      { hostId: HOST, kind: 'done', chatId: 'run-1' },
      { hostId: HOST, kind: 'done', chatId: 'run-2' },
    ]);
  });

  it('remembers up to 500 questions, and a chat the phone wrote to again as its newest', () => {
    const w = world();
    for (let i = 0; i < 500; i++) w.pushes.asked(`q-${i}`);
    w.pushes.answered('q-0');
    expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'answered', requestId: 'q-0' });
    w.pushes.phoneWrote('c-0');
    for (let i = 1; i < 500; i++) w.pushes.phoneWrote(`c-${i}`);
    w.pushes.phoneWrote('c-0');
    w.pushes.phoneWrote('c-500');
    w.pushes.chatEvent('c-0', { type: 'turn_ended', outcome: 'done' });
    expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'replied', chatId: 'c-0' });
  });

  it('remembers a bounded number of questions and chats', () => {
    const w = world();
    for (let i = 0; i < 1_000; i++) w.pushes.asked(`q-${i}`);
    w.sent.length = 0;
    w.pushes.answered('q-0');
    w.pushes.answered('q-999');
    expect(w.sent.map((p) => (p.kind === 'answered' ? p.requestId : null))).toEqual(['q-999']);
  });
});
