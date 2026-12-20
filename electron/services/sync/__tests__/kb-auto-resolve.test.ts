import { describe, expect, it } from 'vitest';
import { mergeKbMeta } from '../kb-auto-resolve.js';

const edited = (at: string, tag: string) => ({ last_editor: { at }, tag });

describe('mergeKbMeta', () => {
  it('ranks edit times as plain strings, by code unit', () => {
    // '+' sorts before '.' by code unit, but after it in locale order.
    const offset = edited('2026-10-06T14:03:00+00:00', 'offset');
    const millis = edited('2026-10-06T14:03:00.000Z', 'millis');
    expect(mergeKbMeta([offset, millis]).tag).toBe('millis');
    expect(mergeKbMeta([millis, offset]).tag).toBe('millis');
  });

  it('keeps the newest edit and the latest review time any version recorded', () => {
    const older = { ...edited('2026-10-06T14:03:00.000Z', 'older'), reviewed_at: '2026-10-09T00:00:00.000Z' };
    const newer = { ...edited('2026-10-07T14:03:00.000Z', 'newer'), reviewed_at: '2026-10-08T00:00:00.000Z' };
    expect(mergeKbMeta([newer, older])).toMatchObject({ tag: 'newer', reviewed_at: '2026-10-09T00:00:00.000Z' });
  });
});
