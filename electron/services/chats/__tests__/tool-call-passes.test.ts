// @vitest-environment node
// A chat's tool call runs only under a pass the user's answer opened: the same chat, the same vault,
// the same asset, and the tool the user allowed (or a look request that tool makes on the way).
import { describe, expect, it } from 'vitest';
import { ToolCallPasses, type PassedRequest } from '../tool-call-passes.js';

const CHAT = { id: 'chat-1', name: 'Patch the web servers' };

const run = (over: Partial<PassedRequest> = {}): PassedRequest => ({
  tool: 'terminal_execute',
  toolClass: 'act',
  vaultId: 'vault-a',
  targetId: 'session-1',
  riskyText: null,
  inputs: 7,
  ...over,
});

function withPass() {
  const passes = new ToolCallPasses();
  const book = passes.register('token-1', () => CHAT);
  book.open({ toolUseId: 'toolu_1', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1' });
  return { passes, book };
}

describe('which chat a session token belongs to', () => {
  it('names the chat of a registered token and nothing for any other', () => {
    const passes = new ToolCallPasses();
    const book = passes.register('token-1', () => CHAT);
    expect(passes.chatOf('token-1')).toEqual(CHAT);
    expect(passes.chatOf('token-2')).toBeNull();
    expect(passes.chatOf(undefined)).toBeNull();
    book.release();
    expect(passes.chatOf('token-1')).toBeNull();
  });

  it("remembers the token of a chat that ended, and only that", () => {
    const passes = new ToolCallPasses();
    const book = passes.register('token-1', () => CHAT);
    expect(passes.ended('token-1')).toBe(false);
    book.release();
    expect(passes.ended('token-1')).toBe(true);
    expect(passes.ended('token-2')).toBe(false);
    expect(passes.ended(undefined)).toBe(false);
  });
});

describe('what an open pass covers', () => {
  it('covers the allowed tool on the same vault and asset', () => {
    const { passes } = withPass();
    expect(passes.covers('token-1', run())).toBe(true);
  });

  it('covers nothing without a pass, or for another token', () => {
    const passes = new ToolCallPasses();
    passes.register('token-1', () => CHAT);
    expect(passes.covers('token-1', run())).toBe(false);
    const { passes: other } = withPass();
    expect(other.covers('token-2', run())).toBe(false);
  });

  it('does not cover another vault, another asset or another tool that changes things', () => {
    const { passes } = withPass();
    expect(passes.covers('token-1', run({ vaultId: 'vault-b' }))).toBe(false);
    expect(passes.covers('token-1', run({ vaultId: null }))).toBe(false);
    expect(passes.covers('token-1', run({ targetId: 'session-2' }))).toBe(false);
    expect(passes.covers('token-1', run({ tool: 'terminal_send_keys' }))).toBe(false);
    expect(passes.covers('token-1', run({ tool: 'credential_delete', toolClass: 'always-ask', targetId: null }))).toBe(false);
  });

  it('covers the look requests the allowed tool makes on the way, on the same vault and asset', () => {
    const { passes } = withPass();
    expect(passes.covers('token-1', run({ tool: 'terminal_read_pane', toolClass: 'look' }))).toBe(true);
    expect(passes.covers('token-1', run({ tool: 'entry_list', toolClass: 'look', targetId: null }))).toBe(true);
    expect(passes.covers('token-1', run({ tool: 'terminal_read_pane', toolClass: 'look', targetId: 'session-2' }))).toBe(false);
    expect(passes.covers('token-1', run({ tool: 'terminal_read_pane', toolClass: 'look', vaultId: 'vault-b' }))).toBe(false);
  });

  it('covers a request of no asset only when its tool or class fits', () => {
    const { passes } = withPass();
    expect(passes.covers('token-1', run({ targetId: null }))).toBe(true);
    expect(passes.covers('token-1', run({ tool: 'local_shell_create', targetId: null }))).toBe(false);
  });

  it('lets a tool that edits notes save them', () => {
    const passes = new ToolCallPasses();
    const book = passes.register('token-1', () => CHAT);
    book.open({ toolUseId: 'toolu_1', tool: 'entry_edit_notes', vaultId: 'vault-a', targetId: 'entry-1' });
    expect(passes.covers('token-1', run({ tool: 'entry_update_notes', targetId: 'entry-1' }))).toBe(true);
    expect(passes.covers('token-1', run({ tool: 'entry_update_notes', targetId: 'entry-2' }))).toBe(false);
    expect(passes.covers('token-1', run({ tool: 'document_update', targetId: 'entry-1' }))).toBe(false);
  });

  it('covers an asset-less pass only for requests of no asset', () => {
    const passes = new ToolCallPasses();
    const book = passes.register('token-1', () => CHAT);
    book.open({ toolUseId: 'toolu_1', tool: 'local_shell_create', vaultId: 'vault-a', targetId: null });
    expect(passes.covers('token-1', run({ tool: 'local_shell_create', targetId: null }))).toBe(true);
    expect(passes.covers('token-1', run({ tool: 'local_shell_create', targetId: 'session-9' }))).toBe(false);
  });
});

describe('a pass for a risky command', () => {
  function withRiskyPass() {
    const passes = new ToolCallPasses();
    const book = passes.register('token-1', () => CHAT);
    book.open({ toolUseId: 'toolu_1', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1', riskyText: 'rm notes.txt', inputs: 7 });
    return passes;
  }

  it('covers that exact text and no other', () => {
    const passes = withRiskyPass();
    expect(passes.covers('token-1', run({ toolClass: 'always-ask', riskyText: 'rm notes.txt' }))).toBe(true);
    expect(passes.covers('token-1', run({ toolClass: 'always-ask', riskyText: 'rm notes.txt ' }))).toBe(false);
    expect(passes.covers('token-1', run({ toolClass: 'always-ask', riskyText: 'rm -rf /' }))).toBe(false);
    expect(passes.covers('token-1', run({ riskyText: null }))).toBe(false);
  });

  it('ends when an agent sent something else into the session', () => {
    expect(withRiskyPass().covers('token-1', run({ toolClass: 'always-ask', riskyText: 'rm notes.txt', inputs: 8 }))).toBe(false);
  });

  it('still covers the look requests the tool makes on the way', () => {
    expect(withRiskyPass().covers('token-1', run({ tool: 'terminal_read_pane', toolClass: 'look' }))).toBe(true);
  });

  it('is needed: a pass that names no risky text covers no risky command', () => {
    const { passes } = withPass();
    expect(passes.covers('token-1', run({ toolClass: 'always-ask', riskyText: 'rm notes.txt' }))).toBe(false);
  });
});

describe('when a pass ends', () => {
  it('ends with its tool call result', () => {
    const { passes, book } = withPass();
    book.open({ toolUseId: 'toolu_2', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-2' });
    book.close('toolu_1');
    expect(passes.covers('token-1', run())).toBe(false);
    expect(passes.covers('token-1', run({ targetId: 'session-2' }))).toBe(true);
  });

  it('ends with the turn, and all of them end with the chat', () => {
    const { passes, book } = withPass();
    book.closeAll();
    expect(passes.covers('token-1', run())).toBe(false);
    book.open({ toolUseId: 'toolu_3', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1' });
    book.release();
    expect(passes.covers('token-1', run())).toBe(false);
    book.open({ toolUseId: 'toolu_4', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1' });
    expect(passes.covers('token-1', run())).toBe(false);
  });

  it('a released book does not end a newer registration of the same token', () => {
    const passes = new ToolCallPasses();
    const old = passes.register('token-1', () => CHAT);
    const book = passes.register('token-1', () => ({ id: 'chat-2', name: 'Other' }));
    old.release();
    expect(passes.chatOf('token-1')).toEqual({ id: 'chat-2', name: 'Other' });
    book.open({ toolUseId: 'toolu_1', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1' });
    expect(passes.covers('token-1', run())).toBe(true);
  });
});
