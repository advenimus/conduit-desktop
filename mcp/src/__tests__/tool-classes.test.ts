import { describe, expect, it } from 'vitest';
import { TOOL_CLASSES, toolCallClass } from '../tool-classes.js';
import { buildToolRegistry } from '../tool-registry.js';

describe('tool classes', () => {
  it('gives every registered tool exactly one class and names nothing else', () => {
    const registered = [...buildToolRegistry().keys()].sort();
    expect(Object.keys(TOOL_CLASSES).sort()).toEqual(registered);
    expect(registered).toHaveLength(83);
  });

  it('lets only always-ask tools say they need the user\'s approval', () => {
    for (const [name, entry] of buildToolRegistry()) {
      if (TOOL_CLASSES[name] === 'always-ask') continue;
      expect([name, /requires user approval/i.test(entry.definition.description)]).toEqual([name, false]);
    }
  });

  it('stops the server from starting with a tool that has no class', () => {
    const { kb_log: _dropped, ...withoutOne } = TOOL_CLASSES;
    expect(() => buildToolRegistry(withoutOne)).toThrow('kb_log has no tool class');
  });

  it('matches the approval rules: 35 Look, 43 Act, 5 Always-ask', () => {
    const names = (c: string) => Object.keys(TOOL_CLASSES).filter((n) => TOOL_CLASSES[n] === c).sort();
    expect(names('look')).toHaveLength(35);
    expect(names('act')).toHaveLength(43);
    expect(names('always-ask')).toEqual(['credential_delete', 'scheduled_chat_create', 'scheduled_chat_delete', 'scheduled_chat_update', 'secret_reveal']);
  });

  it('makes creating, changing, pausing, resuming or deleting a scheduled chat always-ask, and listing them a Look', () => {
    expect(toolCallClass('scheduled_chat_create', {})).toBe('always-ask');
    expect(toolCallClass('scheduled_chat_update', { paused: true })).toBe('always-ask');
    expect(toolCallClass('scheduled_chat_update', { paused: false })).toBe('always-ask');
    expect(toolCallClass('scheduled_chat_delete', {}, { targetIsOwn: true })).toBe('always-ask');
    expect(toolCallClass('scheduled_chat_list', {})).toBe('look');
  });

  it('keeps the calls the user settled', () => {
    const settled: Record<string, string> = {
      connection_open: 'act',
      connection_open_entry: 'look',
      local_shell_create: 'act',
      rdp_resize: 'look',
      rdp_mouse_move: 'act',
      vnc_mouse_scroll: 'act',
      website_mouse_move: 'act',
      website_navigate: 'act',
      website_reload: 'act',
      website_execute_js: 'act',
      ssh_key_generate: 'act',
      credential_create: 'act',
      secret_commit: 'act',
      document_update: 'act',
      entry_update_notes: 'act',
      kb_write: 'look',
      kb_archive: 'look',
      kb_dismiss_migration: 'look',
      kb_import_notes: 'act',
    };
    for (const [tool, toolClass] of Object.entries(settled)) expect([tool, TOOL_CLASSES[tool]]).toEqual([tool, toolClass]);
  });
});

describe('the class of one call', () => {
  it('is Look for closing the chat\'s own session or tab, and Act for anyone else\'s', () => {
    expect(toolCallClass('connection_close', { connection_id: 's1' }, { targetIsOwn: true })).toBe('look');
    expect(toolCallClass('website_close_tab', { session_id: 's1', tab_id: 't1' }, { targetIsOwn: true })).toBe('look');
    expect(toolCallClass('connection_close', { connection_id: 's1' }, { targetIsOwn: false })).toBe('act');
    expect(toolCallClass('website_close_tab', { session_id: 's1', tab_id: 't1' }, { targetIsOwn: false })).toBe('act');
  });

  it('treats a close with no word on whose target it is as Act', () => {
    expect(toolCallClass('connection_close', { connection_id: 's1' })).toBe('act');
    expect(toolCallClass('website_close_tab', { session_id: 's1', tab_id: 't1' })).toBe('act');
  });

  it('makes a credential read with reveal always-ask, and keeps a plain read Look', () => {
    expect(toolCallClass('credential_read', { credential_id: 'c1', reveal: true, purpose: 'read it out' })).toBe('always-ask');
    expect(toolCallClass('credential_read', { credential_id: 'c1' })).toBe('look');
    expect(toolCallClass('credential_read', { credential_id: 'c1', reveal: false })).toBe('look');
  });

  it('gives every other tool its class from the table, whatever the call or its target', () => {
    for (const [tool, toolClass] of Object.entries(TOOL_CLASSES)) {
      if (tool === 'connection_close' || tool === 'website_close_tab') continue;
      const args = { reveal: tool === 'credential_read' ? undefined : true };
      expect([tool, toolCallClass(tool, args, { targetIsOwn: true })]).toEqual([tool, toolClass]);
      expect([tool, toolCallClass(tool, args, { targetIsOwn: false })]).toEqual([tool, toolClass]);
    }
  });

  it('does not change with the vault the call targets', () => {
    for (const tool of Object.keys(TOOL_CLASSES)) {
      const base = toolCallClass(tool, { entry_id: 'e1' });
      expect([tool, toolCallClass(tool, { entry_id: 'e1', vault: 'team:v1' })]).toEqual([tool, base]);
      expect([tool, toolCallClass(tool, { entry_id: 'e1', vault_id: 'personal' })]).toEqual([tool, base]);
    }
  });

  it('asks every time for a tool it does not know', () => {
    expect(toolCallClass('rm_everything', {})).toBe('always-ask');
    expect(toolCallClass('toString', {})).toBe('always-ask');
  });
});
