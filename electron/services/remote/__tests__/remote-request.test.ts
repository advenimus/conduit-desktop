// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseRemoteRequest, READ_LIMIT_MAX, REQUEST_KINDS } from '../remote-request.js';

const req = (t: string, args?: unknown, extra: Record<string, unknown> = {}) => ({ v: 1, id: 'r-1', t, ...(args === undefined ? {} : { args }), ...extra });

describe('requests from a paired phone', () => {
  it('reads each request the link carries', () => {
    expect(parseRemoteRequest(req('host.info'))).toEqual({ ok: true, request: { id: 'r-1', t: 'host.info', recheck: false } });
    expect(parseRemoteRequest(req('chats.list'))).toEqual({ ok: true, request: { id: 'r-1', t: 'chats.list' } });
    expect(parseRemoteRequest(req('chat.read', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.read', chatId: 'c1', before: null, limit: 50 } });
    expect(parseRemoteRequest(req('chat.read', { chatId: 'c1', before: 120, limit: 10 }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.read', chatId: 'c1', before: 120, limit: 10 } });
    expect(parseRemoteRequest(req('chat.watch', { chatId: 'c1', from: 7 }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.watch', chatId: 'c1', from: 7 } });
    expect(parseRemoteRequest(req('chat.unwatch', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.unwatch', chatId: 'c1' } });
    expect(parseRemoteRequest(req('chat.send', { chatId: 'c1', text: 'hi' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.send', chatId: 'c1', text: 'hi' } });
  });

  it('takes the provider, approval mode, vault reach, model, effort and memory choice of a new chat, and its first message, and nothing else', () => {
    const parsed = parseRemoteRequest(
      req('chat.start', {
        provider: 'claude',
        approvalMode: 'full_auto',
        reach: ['v1'],
        model: 'opus',
        effort: null,
        text: 'go',
        context: { kind: 'carry_over', from: 'codex', summary: 'made up' },
        memoryOff: true,
      }),
    );
    expect(parsed).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.start', start: { provider: 'claude', approvalMode: 'full_auto', reach: ['v1'], model: 'opus', effort: null, memoryOff: true }, text: 'go' },
    });
    const plain = parseRemoteRequest(req('chat.start', { provider: 'codex', text: 'go' }));
    expect(plain).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.start', start: { provider: 'codex' }, text: 'go' } });
  });

  it('refuses a new chat that names a chat to go on from, as older phones sent: a chat keeps its provider', () => {
    for (const continueFrom of ['c0', '', 7, null]) {
      expect(parseRemoteRequest(req('chat.start', { provider: 'claude', text: 'go', continueFrom }))).toMatchObject({
        ok: false,
        error: { code: 'bad_request', message: 'A chat keeps its provider. Start a new chat instead.' },
      });
    }
  });

  it("reads a chat's settings and each change to one, passing the value on for the desktop's own checks", () => {
    expect(parseRemoteRequest(req('chat.settings', { chatId: 'c1' }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.settings', chatId: 'c1' } });
    expect(parseRemoteRequest(req('chat.set_model', { chatId: 'c1', model: 'opus' }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.set_model', chatId: 'c1', change: { kind: 'model', model: 'opus' } },
    });
    expect(parseRemoteRequest(req('chat.set_effort', { chatId: 'c1', effort: null }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.set_effort', chatId: 'c1', change: { kind: 'effort', effort: null } },
    });
    expect(parseRemoteRequest(req('chat.set_approval_mode', { chatId: 'c1', mode: 'ask' }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.set_approval_mode', chatId: 'c1', change: { kind: 'approval_mode', mode: 'ask' } },
    });
    expect(parseRemoteRequest(req('chat.set_reach', { chatId: 'c1', reach: ['v1'] }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.set_reach', chatId: 'c1', change: { kind: 'reach', reach: ['v1'] } },
    });
  });

  it('refuses a change that does not name its chat or its value', () => {
    expect(parseRemoteRequest(req('chat.settings', {}))).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No chat was named.' } });
    expect(parseRemoteRequest(req('chat.set_model', { chatId: 'c1' }))).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No model was named.' } });
    expect(parseRemoteRequest(req('chat.set_effort', { chatId: 'c1' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(parseRemoteRequest(req('chat.set_approval_mode', { chatId: 'c1' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(parseRemoteRequest(req('chat.set_reach', { model: 'x' }))).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No chat was named.' } });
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

describe('fetching and answering a waiting question from a paired phone', () => {
  const bind = { requestId: 'q-1', call: 'c'.repeat(43), offer: 'o-1' };

  it('reads a fetch of one question by its id', () => {
    expect(parseRemoteRequest(req('question.get', { requestId: 'q-1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'question.get', requestId: 'q-1' } });
    expect(parseRemoteRequest(req('question.get', { requestId: '' }))).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No question was named.' } });
    expect(parseRemoteRequest(req('question.get', {}))).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No question was named.' } });
  });

  it('reads an answer with what binds it, the choice as the desktop reads it, and the phone key’s signature', () => {
    expect(parseRemoteRequest(req('question.answer', { ...bind, choice: 'once' }))).toEqual({
      ok: true,
      request: { id: 'r-1', t: 'question.answer', reply: { ...bind, answer: { choice: 'once' }, sig: null } },
    });
    expect(parseRemoteRequest(req('question.answer', { ...bind, choice: 'asset_in_chat', sig: 's'.repeat(86) }))).toMatchObject({
      ok: true,
      request: { reply: { answer: { choice: 'asset_in_chat' }, sig: 's'.repeat(86) } },
    });
    expect(parseRemoteRequest(req('question.answer', { ...bind, choice: 'deny', note: `  ${'n'.repeat(600)} ` }))).toMatchObject({
      ok: true,
      request: { reply: { answer: { choice: 'deny', note: 'n'.repeat(500) }, sig: null } },
    });
  });

  it('refuses an answer missing what binds it, with an unknown choice, or a signature that is not text of a signature’s size', () => {
    const bad = (args: Record<string, unknown>) => parseRemoteRequest(req('question.answer', { ...bind, choice: 'once', ...args }));
    expect(bad({ requestId: undefined })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No question was named.' } });
    expect(bad({ requestId: 'q'.repeat(101) })).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(bad({ requestId: 'q'.repeat(100) })).toMatchObject({ ok: true });
    for (const name of ['call', 'offer']) {
      for (const value of [undefined, '', 7, 'x'.repeat(129)]) {
        expect(bad({ [name]: value })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The answer does not say which question it is for.' } });
      }
      expect(bad({ [name]: 'x'.repeat(128) })).toMatchObject({ ok: true });
    }
    for (const choice of [undefined, 'always', 'ONCE', 1]) {
      expect(bad({ choice })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'That is not an answer to the question.' } });
    }
    for (const sig of [true, 7, null, ['s'], 's'.repeat(129)]) {
      expect(bad({ sig })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The answer’s signature cannot be read.' } });
    }
    expect(bad({ sig: 's'.repeat(128) })).toMatchObject({ ok: true });
    expect(bad({ verified: 'biometry' })).toMatchObject({ ok: true, request: { reply: { sig: null } } });
  });

  it('reads the summary a phone with several hosts asks each one for, taking no arguments', () => {
    expect(parseRemoteRequest(req('host.summary'))).toEqual({ ok: true, request: { id: 'r-1', t: 'host.summary' } });
    expect(parseRemoteRequest(req('host.summary', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'host.summary' } });
  });
});

describe('stopping a reply from a paired phone', () => {
  it('reads a stop naming only the chat', () => {
    expect(parseRemoteRequest(req('chat.stop', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.stop', chatId: 'c1' } });
    expect(parseRemoteRequest(req('chat.stop', {}))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });
});

describe('rewinding a chat and its pictures from a paired phone', () => {
  it('reads a rewind, its plan, and whether to close the sessions it opened, which stay open unless asked', () => {
    expect(parseRemoteRequest(req('chat.rewind_plan', { chatId: 'c1', messageId: 'm1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.rewind_plan', chatId: 'c1', messageId: 'm1' } });
    expect(parseRemoteRequest(req('chat.rewind', { chatId: 'c1', messageId: 'm1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.rewind', chatId: 'c1', messageId: 'm1', closeSessions: false } });
    expect(parseRemoteRequest(req('chat.rewind', { chatId: 'c1', messageId: 'm1', closeSessions: true }))).toMatchObject({ ok: true, request: { closeSessions: true } });
    const bad = (args: Record<string, unknown>) => parseRemoteRequest(req('chat.rewind', { chatId: 'c1', messageId: 'm1', ...args }));
    for (const messageId of [undefined, '', 3, 'm'.repeat(101)]) expect(bad({ messageId })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No message was named.' } });
    expect(bad({ messageId: 'm'.repeat(100) })).toMatchObject({ ok: true });
    for (const closeSessions of ['yes', 1, null]) expect(bad({ closeSessions })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say whether to close the sessions.' } });
    expect(parseRemoteRequest(req('chat.rewind_plan', { chatId: 'c1' }))).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No message was named.' } });
  });

  it("reads a request for a chat's sessions, a saved picture, and a session's picture while it is shown", () => {
    expect(parseRemoteRequest(req('chat.sessions', { chatId: 'c1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.sessions', chatId: 'c1' } });
    expect(parseRemoteRequest(req('chat.picture', { chatId: 'c1', index: 4 }))).toEqual({ ok: true, request: { id: 'r-1', t: 'chat.picture', chatId: 'c1', index: 4, image: 0 } });
    expect(parseRemoteRequest(req('chat.picture', { chatId: 'c1', index: 4, image: 2 }))).toMatchObject({ ok: true, request: { image: 2 } });
    expect(parseRemoteRequest(req('session.watch', { chatId: 'c1', sessionId: 's1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'session.watch', chatId: 'c1', sessionId: 's1', maxWidth: 1024 } });
    expect(parseRemoteRequest(req('session.watch', { chatId: 'c1', sessionId: 's1', maxWidth: 320 }))).toMatchObject({ ok: true, request: { maxWidth: 320 } });
    expect(parseRemoteRequest(req('session.watch', { chatId: 'c1', sessionId: 's1', maxWidth: 2048 }))).toMatchObject({ ok: true, request: { maxWidth: 2048 } });
    expect(parseRemoteRequest(req('session.unwatch', { sessionId: 's1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'session.unwatch', sessionId: 's1' } });
  });

  it('refuses a picture or session request that does not say which one', () => {
    const bad = (t: string, args: Record<string, unknown>) => parseRemoteRequest(req(t, args));
    expect(bad('chat.picture', { chatId: 'c1' })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say which picture.' } });
    expect(bad('chat.picture', { chatId: 'c1', index: -1 })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say which picture.' } });
    expect(bad('chat.picture', { chatId: 'c1', index: 1, image: 1.5 })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say which picture.' } });
    for (const sessionId of [undefined, '', 5, 's'.repeat(101)]) {
      expect(bad('session.watch', { chatId: 'c1', sessionId })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No session was named.' } });
      expect(bad('session.unwatch', { sessionId })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No session was named.' } });
    }
    expect(bad('session.watch', { chatId: 'c1', sessionId: 's'.repeat(100) })).toMatchObject({ ok: true });
    expect(bad('session.watch', { sessionId: 's1' })).toMatchObject({ ok: false, error: { message: 'No chat was named.' } });
    for (const maxWidth of [319, 2049, 'wide', 500.5]) {
      expect(bad('session.watch', { chatId: 'c1', sessionId: 's1', maxWidth })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Ask for a picture 320 to 2048 pixels wide.' } });
    }
  });
});

describe('scheduled chats from a paired phone', () => {
  it('reads a listing, a pause or resume, and a run now', () => {
    expect(parseRemoteRequest(req('scheduled.list'))).toEqual({ ok: true, request: { id: 'r-1', t: 'scheduled.list' } });
    expect(parseRemoteRequest(req('scheduled.set_paused', { id: 's1', paused: true }))).toEqual({ ok: true, request: { id: 'r-1', t: 'scheduled.set_paused', scheduleId: 's1', paused: true } });
    expect(parseRemoteRequest(req('scheduled.set_paused', { id: 's1', paused: false }))).toMatchObject({ ok: true, request: { paused: false } });
    expect(parseRemoteRequest(req('scheduled.run_now', { id: 's1' }))).toEqual({ ok: true, request: { id: 'r-1', t: 'scheduled.run_now', scheduleId: 's1' } });
  });

  it('refuses a pause or run now that does not name the scheduled chat or say which way', () => {
    const bad = (t: string, args: Record<string, unknown>) => parseRemoteRequest(req(t, args));
    for (const id of [undefined, '', 4, 'x'.repeat(101)]) {
      expect(bad('scheduled.run_now', { id })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'No scheduled chat was named.' } });
    }
    expect(bad('scheduled.run_now', { id: 'x'.repeat(100) })).toMatchObject({ ok: true });
    for (const paused of [undefined, 'yes', 0]) {
      expect(bad('scheduled.set_paused', { id: 's1', paused })).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Say whether to pause the scheduled chat.' } });
    }
  });

  it('refuses creating, changing or deleting a scheduled chat by name: that is done at the host', () => {
    for (const t of ['scheduled.create', 'scheduled.update', 'scheduled.delete']) {
      expect(parseRemoteRequest(req(t, { id: 's1', name: 'Nightly' }))).toEqual({
        ok: false,
        id: 'r-1',
        error: { code: 'refused', message: 'Set up, change or delete scheduled chats on the computer itself.' },
      });
    }
  });

  it('asks for a fresh provider check on host.info only when told to', () => {
    expect(parseRemoteRequest(req('host.info', { recheck: true }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'host.info', recheck: true } });
    expect(parseRemoteRequest(req('host.info', { recheck: 'yes' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });

  it('refuses a memory choice for a new chat that is not true or false', () => {
    expect(parseRemoteRequest(req('chat.start', { provider: 'claude', text: 'go', memoryOff: 'yes' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });

  it("reads a new chat's start id, and refuses one that is not an id", () => {
    expect(parseRemoteRequest(req('chat.start', { provider: 'codex', text: 'go', startId: 'sheet-1' }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.start', start: { provider: 'codex', startId: 'sheet-1' }, text: 'go' },
    });
    expect(parseRemoteRequest(req('chat.start', { provider: 'codex', text: 'go', startId: 7 }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(parseRemoteRequest(req('chat.start', { provider: 'codex', text: 'go', startId: 'has space' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });

  it("reads Continue, a chat's marks, Switch back and a search", () => {
    expect(parseRemoteRequest(req('chat.continue', { chatId: 'c1', text: 'ignored' }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.continue', chatId: 'c1' } });
    expect(parseRemoteRequest(req('chat.mark', { chatId: 'c1', name: 'Backups', pinned: true, archived: false, closeSessions: false, other: 1 }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'chat.mark', chatId: 'c1', mark: { name: 'Backups', pinned: true, archived: false, closeSessions: false } },
    });
    expect(parseRemoteRequest(req('chat.mark', { chatId: 'c1', name: null }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.mark', chatId: 'c1', mark: { name: null } } });
    expect(parseRemoteRequest(req('chat.switch_back', { chatId: 'c1', part: 'p1' }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.switch_back', chatId: 'c1', part: 'p1' } });
    expect(parseRemoteRequest(req('chats.search', { query: 'backups' }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chats.search', query: 'backups' } });
  });

  it('refuses a mark that changes nothing or is not well formed, a part not named, and a search that is not text or too long', () => {
    for (const args of [{ chatId: 'c1' }, { chatId: 'c1', closeSessions: true }, { chatId: 'c1', pinned: 'yes' }, { chatId: 'c1', archived: 1 }, { chatId: 'c1', name: 7 }, { chatId: 'c1', name: 'x'.repeat(1001) }]) {
      expect(parseRemoteRequest(req('chat.mark', args))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    }
    for (const part of [undefined, '', 7, 'x'.repeat(101)]) {
      expect(parseRemoteRequest(req('chat.switch_back', { chatId: 'c1', part }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    }
    for (const query of [undefined, 7, 'x'.repeat(201)]) {
      expect(parseRemoteRequest(req('chats.search', { query }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    }
  });

  it("reads the answers to a chat's memory notes and offer card, each naming its note or offer", () => {
    expect(parseRemoteRequest(req('memory.undo', { chatId: 'c1', noteId: 'n1' }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'memory.undo', chatId: 'c1', noteId: 'n1' } });
    expect(parseRemoteRequest(req('memory.keep', { chatId: 'c1', noteId: 'n1' }))).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'memory.keep', chatId: 'c1', noteId: 'n1' } });
    expect(parseRemoteRequest(req('memory.offer_decline', { chatId: 'c1', offerId: 'o1' }))).toStrictEqual({
      ok: true,
      request: { id: 'r-1', t: 'memory.offer_decline', chatId: 'c1', offerId: 'o1' },
    });
    expect(parseRemoteRequest(req('memory.undo', { chatId: 'c1' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(parseRemoteRequest(req('memory.offer_decline', { chatId: 'c1', noteId: 'n1' }))).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(parseRemoteRequest(req('memory.create_vault', { chatId: 'c1' }))).toMatchObject({ ok: false, error: { code: 'unknown_request' } });
  });
});

describe('what each request is when it comes again under its id', () => {
  const vector = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../__vectors__/remote-requests.json', import.meta.url)), 'utf8')) as {
    requests: Record<string, string>;
  };

  it('classes every request the link carries as the phone does', () => {
    expect(REQUEST_KINDS).toEqual(vector.requests);
  });

  it('carries every classed request', () => {
    for (const t of Object.keys(REQUEST_KINDS)) {
      const parsed = parseRemoteRequest({ v: 1, id: 'k', t });
      expect(parsed.ok || parsed.error.code !== 'unknown_request', t).toBe(true);
    }
  });
});
