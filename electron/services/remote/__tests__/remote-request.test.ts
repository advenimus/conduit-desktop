// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseRemoteRequest, READ_LIMIT_MAX } from '../remote-request.js';

const req = (t: string, args?: unknown, extra: Record<string, unknown> = {}) => ({ v: 1, id: 'r-1', t, ...(args === undefined ? {} : { args }), ...extra });

describe('requests from a paired phone', () => {
  it('reads each request the link carries', () => {
    expect(parseRemoteRequest(req('host.info'))).toEqual({ ok: true, request: { id: 'r-1', t: 'host.info' } });
    expect(parseRemoteRequest(req('chats.list'))).toEqual({ ok: true, request: { id: 'r-1', t: 'chats.list' } });
    expect(parseRemoteRequest(req('chat.read', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.read', chatId: 'c1', before: null, limit: 50 } });
    expect(parseRemoteRequest(req('chat.read', { chatId: 'c1', before: 120, limit: 10 }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.read', chatId: 'c1', before: 120, limit: 10 } });
    expect(parseRemoteRequest(req('chat.watch', { chatId: 'c1', from: 7 }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.watch', chatId: 'c1', from: 7 } });
    expect(parseRemoteRequest(req('chat.unwatch', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.unwatch', chatId: 'c1' } });
    expect(parseRemoteRequest(req('chat.send', { chatId: 'c1', text: 'hi' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.send', chatId: 'c1', text: 'hi' } });
  });

  it('takes only the provider, approval mode and vault reach of a new chat, and its first message', () => {
    const parsed = parseRemoteRequest(
      req('chat.start', { provider: 'claude', approvalMode: 'full_auto', reach: ['v1'], text: 'go', model: 'x', context: { kind: 'entry' } }),
    );
    expect(parsed).toEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.start', start: { provider: 'claude', approvalMode: 'full_auto', reach: ['v1'] }, text: 'go' },
    });
    const plain = parseRemoteRequest(req('chat.start', { provider: 'codex', text: 'go' }));
    expect(plain).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.start', start: { provider: 'codex' }, text: 'go' } });
  });

  it('refuses any request the link does not carry, naming it so the phone can tell', () => {
    for (const t of ['session.take_over', 'session.hand_back', 'approval.answer', 'schedule.create', 'chat.delete', 'part', '']) {
      expect(parseRemoteRequest(req(t))).toEqual({ ok: false, id: 'r-1', error: { code: 'unknown_request', message: 'This computer does not take that request.' } });
    }
  });

  it('refuses another protocol version', () => {
    expect(parseRemoteRequest({ ...req('chats.list'), v: 2 })).toEqual({
      ok: false,
      id: 'r-1',
      error: { code: 'unsupported_version', message: 'This computer speaks version 1 of the chat link. Update Conduit on both devices.' },
    });
    expect(parseRemoteRequest({ id: 'r-1', t: 'chats.list' })).toMatchObject({ ok: false, error: { code: 'unsupported_version' } });
  });

  it('refuses a request with no usable id, without an id to answer to', () => {
    for (const id of [undefined, '', 7, 'a'.repeat(65), 'has space', 'semi;colon']) {
      expect(parseRemoteRequest({ v: 1, id, t: 'chats.list' })).toEqual({ ok: false, id: null, error: { code: 'bad_request', message: 'The request has no id.' } });
    }
    expect(parseRemoteRequest(req('chats.list', undefined, { id: 'A-z_0.9:x' }))).toMatchObject({ ok: true });
  });

  it('refuses arguments of the wrong kind', () => {
    const bad = (t: string, args: unknown) => parseRemoteRequest(req(t, args));
    expect(bad('chat.read', null)).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(bad('chat.read', { chatId: '' })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No chat was named.' } });
    expect(bad('chat.read', { chatId: 'x'.repeat(101) })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(bad('chat.read', { chatId: 'x'.repeat(100) })).toMatchObject({ ok: true });
    expect(bad('chat.read', { chatId: 'c', limit: 1 })).toMatchObject({ ok: true, request: { limit: 1 } });
    expect(bad('chat.read', { chatId: 'c', before: -1 })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say where to read up to.' } });
    expect(bad('chat.read', { chatId: 'c', before: 1.5 })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(bad('chat.read', { chatId: 'c', limit: 0 })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Read 1 to 200 events at a time.' } });
    expect(bad('chat.read', { chatId: 'c', limit: 'ten' })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say how many events to read.' } });
    expect(bad('chat.read', { chatId: 'c', limit: READ_LIMIT_MAX + 1 })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(bad('chat.read', { chatId: 'c', limit: READ_LIMIT_MAX })).toMatchObject({ ok: true });
    expect(bad('chat.watch', { chatId: 'c' })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say where to watch from.' } });
    expect(bad('chat.watch', { chatId: 'c', from: '3' })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(bad('chat.send', { chatId: 'c', text: 5 })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The message is empty.' } });
    expect(bad('chat.send', { chatId: 'c', text: '  ' })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The message is empty.' } });
    expect(bad('chat.start', { provider: 'claude' })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The message is empty.' } });
    expect(bad('chats.list', 'x')).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The request is not well formed.' } });
    expect(bad('chats.list', [1])).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });
});
