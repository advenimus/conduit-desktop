// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { logRequest, type ActionLogging } from '../action-logging.js';
import { noteApproval, noteChat } from '../../services/action-log/action-context.js';
import type { ActionRecord } from '../../services/action-log/action-record.js';

const OK = { type: 'Success' as const, payload: {} };
const OFF = { type: 'Error' as const, payload: { code: 'EXTERNAL_AGENTS_OFF', message: 'off' } };

function setup(over: Partial<ActionLogging> = {}) {
  const written: ActionRecord[] = [];
  let clock = 1_000;
  const logging: ActionLogging = {
    now: () => clock,
    newId: () => 'id-1',
    callerOf: () => 'outside',
    conduitNameOf: () => null,
    admitted: () => true,
    userId: () => 'user-1',
    vault: () => ({ id: '/v/work.conduit', name: 'work', kind: 'personal' }),
    classOf: () => 'act',
    asset: () => ({ id: 'e1', name: 'web-01', session_id: 's1' }),
    scrub: () => (t) => t,
    write: (r) => written.push(r),
    ...over,
  };
  const tick = (ms: number) => { clock += ms; };
  return { logging, written, tick };
}

const request = (type = 'TerminalExecute') => ({ type, payload: { session_id: 's1', command: 'uptime -p' }, agent: { id: 'a', client: 'claude-code' } });

describe('logging a request', () => {
  it('writes exactly one record when it runs, with the time it took', async () => {
    const { logging, written, tick } = setup();
    const res = await logRequest(request(), logging, async () => { tick(25); return OK; });
    expect(res).toBe(OK);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      id: 'id-1', at: 1_000, duration_ms: 25, user_id: 'user-1',
      agent: { caller: 'outside', name: 'Claude Code', self_declared: true },
      tool: 'terminal_execute', tool_class: 'act', result: 'ran', approval: 'none_needed',
      vault: { id: '/v/work.conduit' }, asset: { id: 'e1', session_id: 's1' }, summary: 'uptime -p',
    });
  });

  it('writes one record for a refusal before anything ran', async () => {
    const { logging, written } = setup();
    await logRequest(request(), logging, async () => OFF);
    expect(written.map((r) => [r.result, r.error_code, r.approval])).toEqual([['refused', 'EXTERNAL_AGENTS_OFF', 'not_asked']]);
  });

  it('writes one record for a request that throws, and still throws', async () => {
    const { logging, written } = setup();
    await expect(logRequest(request(), logging, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(written.map((r) => [r.result, r.error_code])).toEqual([['failed', 'HANDLER_ERROR']]);
  });

  it('reads nothing from the vault for a request the "Allow external agents" switch refuses', async () => {
    const scrub = vi.fn(() => (t: string) => t);
    const asset = vi.fn(() => null);
    const { logging, written } = setup({ admitted: () => false, scrub, asset });
    await logRequest(request(), logging, async () => OFF);
    expect([scrub, asset].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    expect(written[0]).toMatchObject({ result: 'refused', asset: null, summary: null, vault: { id: '/v/work.conduit' } });
  });

  it("keeps the chat's name with its secrets masked and the open vaults' values scrubbed", async () => {
    const { logging, written } = setup({ callerOf: () => 'conduit', scrub: () => (t) => t.replace('Tr0ub4dor', '[secret]') });
    await logRequest(request(), logging, async () => {
      noteChat({ id: 'chat-1', name: 'Use !!hunter22!! and Tr0ub4dor on web-01', provider: 'claude' });
      return OK;
    });
    expect(written[0]).toMatchObject({ chat_id: 'chat-1', chat_name: 'Use [SECRET_1] and [secret] on web-01', provider: 'claude' });
  });

  it('records what allowed it, noted while it ran', async () => {
    const { logging, written } = setup();
    await logRequest(request(), logging, async () => {
      await Promise.resolve();
      noteApproval({ kind: 'answer', choice: 'once' });
      return OK;
    });
    expect(written[0].approval).toBe('once');
  });

  it('does not log the plan check the MCP process makes for itself', async () => {
    const { logging, written } = setup();
    await logRequest(request('GetTierInfo'), logging, async () => OK);
    expect(written).toEqual([]);
  });

  it('names no agent when the caller sent none, as a direct socket call may', async () => {
    const { logging, written } = setup();
    await logRequest({ type: 'EntryList', payload: {} }, logging, async () => OK);
    expect(written[0].agent).toEqual({ caller: 'outside', name: null, self_declared: true });
  });

  it('names a terminal chat by the name Conduit gave it, not the name its program declares', async () => {
    const { logging, written } = setup({ callerOf: () => 'terminal', conduitNameOf: () => 'Codex terminal chat' });
    await logRequest(request(), logging, async () => OK);
    expect(written[0].agent).toEqual({ caller: 'terminal', name: 'Codex terminal chat', self_declared: false });
  });

  it('answers the request even when the record cannot be written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { logging } = setup({ write: () => { throw new TypeError('disk full'); } });
    expect(await logRequest(request(), logging, async () => OK)).toBe(OK);
    expect(warn).toHaveBeenCalledWith('[action-log] could not write an action record', { name: 'TypeError' });
    const odd = setup({ write: () => { throw 'not an error'; } });
    await logRequest(request(), odd.logging, async () => OK);
    expect(warn).toHaveBeenLastCalledWith('[action-log] could not write an action record', { name: 'Error' });
    warn.mockRestore();
  });

  it('leaves out a fact it cannot read instead of failing the request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const boom = () => { throw new Error('locked'); };
    const { logging, written } = setup({ vault: boom, asset: boom, scrub: boom, classOf: boom, userId: boom });
    expect(await logRequest(request(), logging, async () => OK)).toBe(OK);
    expect(written[0]).toMatchObject({ vault: null, asset: null, summary: null, tool_class: null, user_id: null, result: 'ran' });
    for (const what of ['scrubber', 'account', 'tool class', 'vault', 'asset']) {
      expect(warn).toHaveBeenCalledWith(`[action-log] could not read the ${what} of a request`, { name: 'Error' });
    }
    const noText = setup({ scrub: () => () => { throw 'odd'; } });
    await logRequest(request(), noText.logging, async () => OK);
    expect(warn).toHaveBeenLastCalledWith('[action-log] could not read the text of a request', { name: 'Error' });
    warn.mockRestore();
  });

  it('leaves out the text when no vault can scrub it', async () => {
    const { logging, written } = setup({ scrub: () => null });
    await logRequest(request(), logging, async () => OK);
    expect(written[0].summary).toBeNull();
  });

  it('reads the request before it runs, so a handler changing it cannot change the record', async () => {
    const { logging, written } = setup();
    const req = request();
    await logRequest(req, logging, async () => { req.payload.command = 'Fake-Changed-Value'; return OK; });
    expect(written[0].summary).toBe('uptime -p');
  });
});
