// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { secretUseOf } from '../typed-secrets.js';

const ID = '6f1c2f9e-4444-4c1a-8a1a-000000000001';
const REF = `{{cred:${ID}}}`;
const bytes = (text: string) => Array.from(new TextEncoder().encode(text));

describe('which stored secrets a request would type', () => {
  it('finds refs in each typing request\'s text field, and nowhere else', () => {
    expect(secretUseOf({ type: 'TerminalExecute', payload: { session_id: 's', command: `login ${REF}` } })).toMatchObject({ textFields: ['command'], refs: [expect.objectContaining({ id: ID })] });
    expect(secretUseOf({ type: 'WebSessionFillInput', payload: { session_id: 's', value: REF } })).toMatchObject({ textFields: ['value'] });
    expect(secretUseOf({ type: 'TerminalReadScreen', payload: { session_id: 's', command: REF } })).toBeNull();
    expect(secretUseOf({ type: 'TerminalExecute', payload: { session_id: 's', command: 'uptime' } })).toBeNull();
  });

  it('finds refs in keystroke bytes, and none in bytes that hold no ref or are not UTF-8', () => {
    expect(secretUseOf({ type: 'TerminalSendKeys', payload: { session_id: 's', data: bytes(`${REF}\r`) } })).toMatchObject({ decoded: `${REF}\r` });
    expect(secretUseOf({ type: 'TerminalSendKeys', payload: { session_id: 's', data: bytes('yes\r') } })).toBeNull();
    expect(secretUseOf({ type: 'TerminalSendKeys', payload: { session_id: 's', data: [0xff, 0xfe] } })).toBeNull();
  });

  it('counts a stored credential named by id only when it is text', () => {
    expect(secretUseOf({ type: 'ConnectionOpen', payload: { credential_id: 'c1' } })).toMatchObject({ credentialId: 'c1', refs: [] });
    for (const credential_id of [42, '', null]) {
      expect([credential_id, secretUseOf({ type: 'ConnectionOpen', payload: { credential_id } })]).toEqual([credential_id, null]);
    }
    expect(secretUseOf({ type: 'TerminalExecute', payload: { credential_id: 'c1', command: 'uptime' } })).toBeNull();
  });
});
