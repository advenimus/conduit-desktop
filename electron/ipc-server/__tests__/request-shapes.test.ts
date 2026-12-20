// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkRequest, INVALID_REQUEST, REQUEST_SHAPES } from '../request-shapes.js';
import { requestTypes } from '../request-classes.js';

/** What the reviewer sent as a click's x on the WebView2 engine: code that reads the filled password. */
const INJECTED_X = "0,0);document.title=document.querySelector('input[type=password]').value;(0";

const refusal = (type: string, payload: unknown) => {
  const checked = checkRequest({ type, payload });
  return 'refused' in checked ? (checked.refused.payload as { code: string; message: string }) : null;
};

describe('the shape of every request the socket takes', () => {
  it('has one for every request a tool sends, and none for a request nothing sends', () => {
    const sent = [...requestTypes(), 'GetTierInfo'].sort();
    expect(Object.keys(REQUEST_SHAPES).sort()).toEqual(sent);
  });

  it('refuses a coordinate that is not a finite number, on every request that takes one', () => {
    const point = (x: unknown) => ({ session_id: 's', connection_id: 's', x, y: 0, from_x: x, from_y: 0, to_x: 1, to_y: 1, delta: 1 });
    for (const type of ['WebSessionClick', 'WebSessionMouseMove', 'WebSessionMouseDrag', 'WebSessionMouseScroll', 'RdpClick', 'RdpMouseMove', 'RdpMouseDrag', 'RdpMouseScroll', 'VncClick', 'VncMouseMove', 'VncMouseDrag', 'VncMouseScroll']) {
      for (const x of [INJECTED_X, '12', NaN, Infinity, null, true, [1], { valueOf: 1 }, 1e9]) {
        expect([type, x, refusal(type, point(x))?.code]).toEqual([type, x, INVALID_REQUEST]);
      }
      expect([type, refusal(type, point(12.5))]).toEqual([type, null]);
    }
  });

  it("refuses the reviewer's click, and names what is wrong", () => {
    expect(refusal('WebSessionClick', { session_id: 's', x: INJECTED_X, y: 0 })).toEqual({ code: INVALID_REQUEST, message: 'x must be a finite number. Nothing was done.' });
  });

  it('refuses a payload that is not an object, an unknown type, text too long, a choice not offered, and a whole number with a fraction', () => {
    expect(refusal('WebSessionClick', 'x=1')?.code).toBe(INVALID_REQUEST);
    expect(refusal('NotARealRequest', {})).toEqual({ code: INVALID_REQUEST, message: 'This request type is not known. Nothing was done.' });
    expect(refusal('WebSessionClickElement', { session_id: 's', selector: 'a'.repeat(9_000) })?.message).toContain('longer than');
    expect(refusal('WebSessionClick', { session_id: 's', x: 1, y: 1, button: 'left);alert(1' })?.message).toContain('button must be one of');
    expect(refusal('RdpResize', { connection_id: 's', width: 800.5, height: 600 })?.message).toBe('width must be a whole number. Nothing was done.');
    expect(refusal('TerminalSendKeys', { session_id: 's', data: [1, 256] })?.message).toContain('data item 1');
    expect(refusal('WebSessionClick', { session_id: '', x: 1, y: 1 })?.message).toBe('session_id may not be empty. Nothing was done.');
  });

  it('takes a space as a key, on every request that sends one', () => {
    expect(refusal('WebSessionSendKey', { session_id: 's', key: ' ' })).toBeNull();
    expect(refusal('RdpSendKey', { connection_id: 'c', key: ' ' })).toBeNull();
    expect(refusal('VncSendKey', { connection_id: 'c', key: ' ' })).toBeNull();
    expect(refusal('WebSessionSendKey', { session_id: 's', key: '' })?.message).toBe('key may not be empty. Nothing was done.');
  });

  it('takes a command timeout as long as a timer keeps, and a terminal wait its handler clamps', () => {
    expect(refusal('CommandExecute', { entry_id: 'e', timeout_ms: 2 * 60 * 60 * 1000 })).toBeNull();
    expect(refusal('CommandExecute', { entry_id: 'e', timeout_ms: 2_147_483_647 })).toBeNull();
    expect(refusal('CommandExecute', { entry_id: 'e', timeout_ms: 2_147_483_648 })?.code).toBe(INVALID_REQUEST);
    expect(refusal('TerminalExecute', { session_id: 's', command: 'ls', timeout_ms: 1e12 })).toBeNull();
    expect(refusal('TerminalSendKeys', { session_id: 's', data: [3], wait_ms: 1e12, idle_ms: -1 })).toBeNull();
  });

  it('takes no vault given as null, and an optional id given as empty text for none', () => {
    expect(refusal('CredentialList', { vault: null })).toBeNull();
    expect(refusal('ConnectionOpen', { connection_type: 'ssh', host: 'h', credential_id: '' })).toBeNull();
    expect(refusal('EntryList', { folder_id: '' })).toBeNull();
  });

  it('takes an address as long as Chromium does, and a JPEG quality only as the encoder takes it', () => {
    expect(refusal('WebSessionNavigate', { session_id: 's', url: 'https://a/#'.padEnd(100_000, 'a') })).toBeNull();
    expect(refusal('WebSessionNavigate', { session_id: 's', url: 'https://a/#'.padEnd(2 * 1024 * 1024 + 1, 'a') })?.code).toBe(INVALID_REQUEST);
    for (const quality of [0, 40.5, 101]) expect([quality, refusal('RdpScreenshot', { connection_id: 'c', quality })?.code]).toEqual([quality, INVALID_REQUEST]);
    expect(refusal('WebSessionScreenshot', { session_id: 's', quality: 1 })).toBeNull();
  });

  it('hands on only the fields the shape names, each as given', () => {
    const checked = checkRequest({ type: 'WebSessionFillInput', payload: { session_id: 's', selector: '#pw', value: 'v', password_field_only: true, extra: 1, vault: 'Work' }, agent: { id: 'a' } });
    expect(checked).toEqual({ ok: { type: 'WebSessionFillInput', payload: { session_id: 's', selector: '#pw', value: 'v', vault: 'Work' }, agent: { id: 'a' } } });
  });

  it('takes either form where a field has two, and an object only as a plain one', () => {
    for (const vaults of ['all', ['v1', 'v2']]) expect(refusal('ScheduledChatCreate', { vaults })).toBeNull();
    expect(refusal('ScheduledChatCreate', { vaults: 3 })?.code).toBe(INVALID_REQUEST);
    expect(refusal('ScheduledChatCreate', { timing: { kind: 'daily', time: '09:00' } })).toBeNull();
    expect(refusal('ScheduledChatCreate', { timing: ['daily'] })?.code).toBe(INVALID_REQUEST);
    expect(refusal('ScheduledChatCreate', { timing: new Date() })?.code).toBe(INVALID_REQUEST);
  });
});
