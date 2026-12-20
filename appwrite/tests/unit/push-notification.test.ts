import { describe, expect, it } from 'vitest';
import { apnsNotification, PUSH_TEXTS } from '../../src/api/push/notification.ts';

const HOST = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const REQUEST = '7d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5';
const CHAT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const NOW_S = 1_800_000_000;

describe('what a push to a paired phone carries', () => {
  it('is only ever one of the three fixed texts', () => {
    expect(PUSH_TEXTS).toEqual({ needs: 'Your agent needs you', replied: 'Your agent replied', done: 'Your agent is done' });
  });

  it('asks for the phone at once when a question waits, for press and hold, and names only ids', () => {
    const n = apnsNotification({ kind: 'needs', hostId: HOST, requestId: REQUEST }, NOW_S);
    expect(n.payload).toEqual({
      aps: { alert: { body: 'Your agent needs you' }, sound: 'default', 'mutable-content': 1, category: 'conduit.agent', 'thread-id': 'conduit.agent' },
      conduit: { v: 1, k: 'needs', h: HOST, r: REQUEST },
    });
    expect(n.headers).toMatchObject({ 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': String(NOW_S + 86_400) });
    expect(n.headers['apns-collapse-id']).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it("takes an answered question's notification over quietly, under the same collapse id and text", () => {
    const needs = apnsNotification({ kind: 'needs', hostId: HOST, requestId: REQUEST }, NOW_S);
    const answered = apnsNotification({ kind: 'answered', hostId: HOST, requestId: REQUEST }, NOW_S);
    expect(answered.headers['apns-collapse-id']).toBe(needs.headers['apns-collapse-id']);
    expect(answered.headers['apns-priority']).toBe('5');
    expect(answered.payload).toEqual({
      aps: { alert: { body: 'Your agent needs you' }, 'mutable-content': 1, category: 'conduit.agent', 'thread-id': 'conduit.agent', 'interruption-level': 'passive' },
      conduit: { v: 1, k: 'answered', h: HOST, r: REQUEST },
    });
  });

  it('tells of a reply or a finished chat by its id, one notification per chat', () => {
    const replied = apnsNotification({ kind: 'replied', hostId: HOST, chatId: CHAT }, NOW_S);
    const again = apnsNotification({ kind: 'replied', hostId: HOST, chatId: CHAT }, NOW_S + 5);
    const done = apnsNotification({ kind: 'done', hostId: HOST, chatId: CHAT }, NOW_S);
    expect(replied.payload).toEqual({
      aps: { alert: { body: 'Your agent replied' }, sound: 'default', 'mutable-content': 1, 'thread-id': 'conduit.agent' },
      conduit: { v: 1, k: 'replied', h: HOST, c: CHAT },
    });
    expect(done.payload.aps.alert.body).toBe('Your agent is done');
    expect(again.headers['apns-collapse-id']).toBe(replied.headers['apns-collapse-id']);
    expect(done.headers['apns-collapse-id']).toBe(replied.headers['apns-collapse-id']);
    expect(replied.headers['apns-collapse-id']).not.toBe(apnsNotification({ kind: 'needs', hostId: HOST, requestId: CHAT }, NOW_S).headers['apns-collapse-id']);
  });

  it("sets the app icon to the host's count when the host sends one, and leaves the icon alone when it does not", () => {
    const needs = apnsNotification({ kind: 'needs', hostId: HOST, requestId: REQUEST, badge: 3 }, NOW_S);
    const answered = apnsNotification({ kind: 'answered', hostId: HOST, requestId: REQUEST, badge: 0 }, NOW_S);
    const replied = apnsNotification({ kind: 'replied', hostId: HOST, chatId: CHAT, badge: 1 }, NOW_S);
    expect([needs, answered, replied].map((n) => n.payload.aps.badge)).toEqual([3, 0, 1]);
    expect('badge' in apnsNotification({ kind: 'needs', hostId: HOST, requestId: REQUEST }, NOW_S).payload.aps).toBe(false);
  });

  it('gives each question and each chat its own collapse id, within what APNs takes', () => {
    const other = 'bbbbbbbb-4a5b-4c6d-8e7f-90a1b2c3d4e5';
    const id = (e: Parameters<typeof apnsNotification>[0]) => apnsNotification(e, NOW_S).headers['apns-collapse-id']!;
    const ids = [
      id({ kind: 'needs', hostId: HOST, requestId: REQUEST }),
      id({ kind: 'needs', hostId: HOST, requestId: other }),
      id({ kind: 'replied', hostId: HOST, chatId: CHAT }),
      id({ kind: 'replied', hostId: HOST, chatId: other }),
    ];
    expect(new Set(ids).size).toBe(4);
    expect(ids.every((c) => Buffer.byteLength(c) <= 64)).toBe(true);
  });

  it("keeps one host's notifications apart from another's", () => {
    const other = 'aaaaaaaa-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    expect(apnsNotification({ kind: 'needs', hostId: HOST, requestId: REQUEST }, NOW_S).headers['apns-collapse-id']).not.toBe(
      apnsNotification({ kind: 'needs', hostId: other, requestId: REQUEST }, NOW_S).headers['apns-collapse-id'],
    );
  });
});
