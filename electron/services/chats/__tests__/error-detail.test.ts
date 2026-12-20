import { describe, expect, it } from 'vitest';
import { splitDetails, withDetails } from '../error-detail.js';

describe('error details', () => {
  it('keeps what the provider said apart from the plain words', () => {
    const text = withDetails('Codex could not start this chat.', 'approvals go to "auto_review"');
    expect(splitDetails(text)).toEqual({ text: 'Codex could not start this chat.', detail: 'approvals go to "auto_review"' });
  });

  it('leaves an error with no details as it is', () => {
    expect(withDetails('Plain.', '  ')).toBe('Plain.');
    expect(splitDetails('Plain.')).toEqual({ text: 'Plain.', detail: null });
  });
});
