// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decideToolCall, savedExternalAgentMode } from '../approval-mode.js';

const MODES = ['ask', 'ask_for_changes', 'full_auto'] as const;
const CLASSES = ['look', 'act', 'always-ask'] as const;

describe('what an approval mode does with a tool call', () => {
  it('in Ask for changes, lets Look run and asks for Act', () => {
    expect(decideToolCall({ mode: 'ask_for_changes', toolClass: 'look', vaultOpen: true, covered: false })).toBe('run');
    expect(decideToolCall({ mode: 'ask_for_changes', toolClass: 'act', vaultOpen: true, covered: false })).toBe('ask_normal');
  });

  it('follows the approval rules table for every mode and class', () => {
    // issues/11-approval-rules.md, "What each mode does with each class".
    const table = {
      ask: { look: 'ask_normal', act: 'ask_normal', 'always-ask': 'ask_always' },
      ask_for_changes: { look: 'run', act: 'ask_normal', 'always-ask': 'ask_always' },
      full_auto: { look: 'run', act: 'run', 'always-ask': 'ask_always' },
    } as const;
    for (const [mode, row] of Object.entries(table)) {
      for (const [toolClass, outcome] of Object.entries(row)) {
        const got = decideToolCall({ mode: mode as keyof typeof table, toolClass: toolClass as keyof typeof row, vaultOpen: true, covered: false });
        expect([mode, toolClass, got]).toEqual([mode, toolClass, outcome]);
      }
    }
  });

  it('runs a call an earlier answer covers, except an always-ask action, which asks again', () => {
    for (const mode of MODES) {
      expect(decideToolCall({ mode, toolClass: 'look', vaultOpen: true, covered: true })).toBe('run');
      expect(decideToolCall({ mode, toolClass: 'act', vaultOpen: true, covered: true })).toBe('run');
      expect(decideToolCall({ mode, toolClass: 'always-ask', vaultOpen: true, covered: true })).toBe('ask_always');
    }
  });

  it('reads the saved external agent mode: unset starts at Ask for changes, anything unknown asks most', () => {
    expect(savedExternalAgentMode(undefined)).toBe('ask_for_changes');
    expect(savedExternalAgentMode('ask')).toBe('ask');
    expect(savedExternalAgentMode('ask_for_changes')).toBe('ask_for_changes');
    expect(savedExternalAgentMode('full_auto')).toBe('full_auto');
    for (const junk of [null, '', 'Full auto', 'FULL_AUTO', 'toString', 1, true, {}, ['full_auto']]) {
      expect([junk, savedExternalAgentMode(junk)]).toEqual([junk, 'ask']);
    }
  });

  it('refuses every call, asking nothing, while no vault is open', () => {
    for (const mode of MODES) {
      for (const toolClass of CLASSES) {
        for (const covered of [true, false]) {
          expect([mode, toolClass, decideToolCall({ mode, toolClass, vaultOpen: false, covered })]).toEqual([mode, toolClass, 'refuse']);
        }
      }
    }
  });
});
