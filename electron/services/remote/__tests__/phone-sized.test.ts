// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CUT_MARKER, eventsThatFit, PAGE_EVENTS_MAX_BYTES, phoneSized } from '../phone-sized.js';
import { PHONE_MESSAGE_MAX_BYTES } from '../remote-wire.js';

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');

describe('what is sent to a phone in one message', () => {
  it('holds events up to half of what a phone takes, leaving room for the answer around them', () => {
    expect(PAGE_EVENTS_MAX_BYTES).toBe(PHONE_MESSAGE_MAX_BYTES / 2);
  });

  it('sends an event that fits whole', () => {
    const event = { type: 'tool_result', id: 't1', output: 'ok' };
    expect(phoneSized(event, 1000)).toBe(event);
  });

  it('cuts the longest text of an event too large, ending it with the marker, so it fits', () => {
    const event = { type: 'tool_call', id: 't1', name: 'Write', input: { path: '/etc/hosts', content: 'a'.repeat(5000) } };
    const sized = phoneSized(event, 1000);
    expect(bytes(sized)).toBeLessThanOrEqual(1000);
    expect(sized.input.path).toBe('/etc/hosts');
    expect(sized.input.content.startsWith('aaaa')).toBe(true);
    expect(sized.input.content.endsWith(CUT_MARKER)).toBe(true);
  });

  it('cuts several long texts when cutting one is not enough, and counts characters of more than one byte', () => {
    const event = { type: 'tool_result', id: 't1', output: '€'.repeat(3000), error: '😀'.repeat(3000) };
    const sized = phoneSized(event, 2000);
    expect(bytes(sized)).toBeLessThanOrEqual(2000);
    expect(sized.output.endsWith(CUT_MARKER)).toBe(true);
    expect(sized.error.endsWith(CUT_MARKER)).toBe(true);
    expect(sized.error.replace(CUT_MARKER, '')).toMatch(/^(😀)*$/u);
  });

  it('says what was cut when an event of many small parts cannot be cut to fit', () => {
    const event = { type: 'tool_call', id: 't1', input: Array.from({ length: 500 }, (_, i) => `v${i}`) };
    expect(phoneSized(event, 1000)).toEqual({ type: 'notice', text: CUT_MARKER.trim() });
  });

  it('pages from the newest event back as far as fits, and always holds the newest', () => {
    const events = ['a', 'b', 'c', 'd'].map((t) => ({ type: 'user_message', text: t.repeat(300) }));
    const one = bytes(events[0]) + 1;
    expect(eventsThatFit(events, 2 * one)).toBe(2);
    expect(eventsThatFit(events, 10 * one)).toBe(4);
    expect(eventsThatFit(events, 1)).toBe(1);
    expect(eventsThatFit([], 1)).toBe(0);
  });
});
