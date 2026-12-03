/**
 * What an approval mode does with one tool call. Pure, so the single external agent mode and
 * each chat's own mode decide the same way.
 */

import type { ToolClass } from './tool-classes.js';
import type { ApprovalMode } from './approval-mode-name.js';

export type { ApprovalMode };

export type ToolCallOutcome = 'run' | 'ask_normal' | 'ask_always' | 'refuse';

export interface ToolCallFacts {
  readonly mode: ApprovalMode;
  readonly toolClass: ToolClass;
  /** A vault is open for the caller to use; with none, nothing runs and nothing is asked. */
  readonly vaultOpen: boolean;
  /** An earlier answer already covers this call (This asset in this chat). Never skips an always-ask action. */
  readonly covered: boolean;
}

const MODES: readonly ApprovalMode[] = ['ask', 'ask_for_changes', 'full_auto'];

/** The external agent mode before the user ever picks one: on a fresh install and after the update. */
export const EXTERNAL_AGENT_MODE_START: ApprovalMode = 'ask_for_changes';

/** A saved mode, or `start` when none was ever saved. A value this build does not know falls back to the mode that asks most. */
export function savedMode(raw: unknown, start: ApprovalMode): ApprovalMode {
  if (raw === undefined) return start;
  return MODES.find((mode) => mode === raw) ?? 'ask';
}

/** The saved external agent mode. */
export function savedExternalAgentMode(raw: unknown): ApprovalMode {
  return savedMode(raw, EXTERNAL_AGENT_MODE_START);
}

export function decideToolCall(facts: ToolCallFacts): ToolCallOutcome {
  if (!facts.vaultOpen) return 'refuse';
  if (facts.toolClass === 'always-ask') return 'ask_always';
  if (facts.covered || facts.mode === 'full_auto') return 'run';
  if (facts.toolClass === 'act' || facts.mode === 'ask') return 'ask_normal';
  return 'run';
}
