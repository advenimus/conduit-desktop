// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Question } from '../../approval-queue.js';
import { ALWAYS_ASK_OFFER_MS, ApprovalOffers, callTagOf, NORMAL_OFFER_MS, OFFERS_MAX, type RemoteAnswer } from '../remote-approvals.js';

const KEY = Buffer.alloc(32, 7);

function question(over: Partial<Question> = {}): Question {
  return {
    request_id: 'q-1',
    kind: 'normal',
    choices: ['once', 'asset_in_chat', 'deny'],
    vault: { id: 'v1', name: 'Work' },
    agent_name: 'Claude',
    detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-1', summary: 'uptime' },
    chat: { id: 'c1', name: 'Fix it' },
    mode: 'ask_for_changes',
    self_declared: false,
    ...over,
  };
}

function offers() {
  const clock = { now: 1_000_000 };
  let n = 0;
  const store = new ApprovalOffers({ now: () => clock.now, newId: () => `offer-${++n}` });
  return { store, clock };
}

const asked = (over: Partial<{ requestId: string; kind: 'normal' | 'always_ask'; call: string; chatId: string | null }> = {}) => ({
  requestId: 'q-1',
  kind: 'normal' as const,
  call: 'tag-1',
  chatId: 'c1',
  ...over,
});

function answer(over: Partial<RemoteAnswer> = {}): RemoteAnswer {
  return { requestId: 'q-1', call: 'tag-1', offer: 'offer-1', answer: { choice: 'once' }, verified: null, ...over };
}

describe('the tag that binds a phone’s answer to the exact call', () => {
  it('is the same for the same question and differs when any part of the call differs', () => {
    const tag = callTagOf(KEY, question());
    expect(tag).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(callTagOf(KEY, question())).toBe(tag);
    expect(callTagOf(KEY, { ...question(), mode: 'ask_for_changes', vault: { name: 'Work', id: 'v1' } })).toBe(tag);
    const changed: Partial<Question>[] = [
      { request_id: 'q-2' },
      { kind: 'always_ask' },
      { vault: { id: 'v2', name: 'Work' } },
      { chat: { id: 'c2', name: 'Fix it' } },
      { agent_name: 'Codex' },
      { detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-1', summary: 'reboot' } },
      { detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-2', summary: 'uptime' } },
    ];
    for (const over of changed) expect(callTagOf(KEY, question(over))).not.toBe(tag);
  });

  it('cannot be made without the host’s key, so it tells nothing of what it binds', () => {
    expect(callTagOf(Buffer.alloc(32, 8), question())).not.toBe(callTagOf(KEY, question()));
  });
});

describe('offers to answer a question from the phone', () => {
  it('gives each question a fresh offer that lives ten minutes, or two for an always-ask question', () => {
    const { store } = offers();
    expect(store.offer(asked())).toEqual({ id: 'offer-1', expiresInMs: NORMAL_OFFER_MS });
    expect(store.offer(asked({ requestId: 'q-2', kind: 'always_ask' }))).toEqual({ id: 'offer-2', expiresInMs: ALWAYS_ASK_OFFER_MS });
    expect(NORMAL_OFFER_MS).toBe(600_000);
    expect(ALWAYS_ASK_OFFER_MS).toBe(120_000);
  });

  it('takes an answer bound to the offer’s question and call before it expires', () => {
    const { store, clock } = offers();
    store.offer(asked());
    clock.now += NORMAL_OFFER_MS - 1;
    expect(store.check(answer())).toEqual({ ok: true, chatId: 'c1' });
  });

  it('refuses an answer naming another question than the offer was made for', () => {
    const { store } = offers();
    store.offer(asked());
    expect(store.check(answer({ requestId: 'q-2' }))).toEqual({ ok: false, error: { code: 'refused', message: 'That answer is not for this question.' } });
  });

  it('refuses an answer bound to a different call than the offer was made for', () => {
    const { store } = offers();
    store.offer(asked());
    expect(store.check(answer({ call: 'tag-2' }))).toEqual({ ok: false, error: { code: 'refused', message: 'That answer is not for this question.' } });
  });

  it('refuses an answer once its offer has expired, and one with an offer this link never made', () => {
    const { store, clock } = offers();
    store.offer(asked());
    const expired = { ok: false, error: { code: 'expired', message: 'This question was shown too long ago. Open it again to answer.' } };
    expect(store.check(answer({ offer: 'offer-9' }))).toEqual(expired);
    clock.now += NORMAL_OFFER_MS;
    expect(store.check(answer())).toEqual(expired);
  });

  it('lets an always-ask question be allowed only when the phone confirmed it with Face ID or the passcode, within two minutes', () => {
    const { store, clock } = offers();
    store.offer(asked({ kind: 'always_ask' }));
    expect(store.check(answer())).toEqual({ ok: false, error: { code: 'not_verified', message: 'Confirm with Face ID or the passcode to allow this.' } });
    expect(store.check(answer({ verified: 'biometry' }))).toEqual({ ok: true, chatId: 'c1' });
    expect(store.check(answer({ verified: 'passcode' }))).toEqual({ ok: true, chatId: 'c1' });
    expect(store.check(answer({ answer: { choice: 'deny', note: null } }))).toEqual({ ok: true, chatId: 'c1' });
    clock.now += ALWAYS_ASK_OFFER_MS;
    expect(store.check(answer({ verified: 'biometry' })).ok).toBe(false);
  });

  it('asks no Face ID for a normal question', () => {
    const { store } = offers();
    store.offer(asked());
    expect(store.check(answer({ answer: { choice: 'asset_in_chat' } }))).toEqual({ ok: true, chatId: 'c1' });
  });

  it('keeps an earlier offer good until it expires when the question is offered again', () => {
    const { store } = offers();
    store.offer(asked());
    store.offer(asked());
    expect(store.check(answer({ offer: 'offer-1' })).ok).toBe(true);
    expect(store.check(answer({ offer: 'offer-2' })).ok).toBe(true);
  });

  it('drops expired offers, and the oldest past the most it keeps', () => {
    const { store, clock } = offers();
    store.offer(asked());
    clock.now += NORMAL_OFFER_MS;
    store.offer(asked({ requestId: 'q-2' }));
    expect(store.size).toBe(1);
    for (let i = 0; i < OFFERS_MAX; i += 1) store.offer(asked({ requestId: `q-${i + 3}` }));
    expect(store.size).toBe(OFFERS_MAX);
    expect(store.check(answer({ requestId: 'q-2', offer: 'offer-2' })).ok).toBe(false);
    expect(store.check(answer({ requestId: 'q-3', offer: 'offer-3' })).ok).toBe(true);
  });
});
