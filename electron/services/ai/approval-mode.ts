/**
 * What an approval mode does with one tool call. Pure, so the single external agent mode and,
 * later, each chat's own mode decide the same way.
 */

import type { ToolClass } from './tool-classes.js';

export type ApprovalMode = 'ask' | 'ask_for_changes' | 'full_auto';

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

/** The external agent mode before the user ever picks one (issues/18-phasing-and-migration.md, decision 9). */
export const EXTERNAL_AGENT_MODE_START: ApprovalMode = 'ask_for_changes';

/** The saved external agent mode. A value this build does not know falls back to the mode that asks most. */
export function savedExternalAgentMode(raw: unknown): ApprovalMode {
  if (raw === undefined) return EXTERNAL_AGENT_MODE_START;
  return MODES.find((mode) => mode === raw) ?? 'ask';
}

export function decideToolCall(facts: ToolCallFacts): ToolCallOutcome {
  if (!facts.vaultOpen) return 'refuse';
  if (facts.toolClass === 'always-ask') return 'ask_always';
  if (facts.covered || facts.mode === 'full_auto') return 'run';
  if (facts.toolClass === 'act' || facts.mode === 'ask') return 'ask_normal';
  return 'run';
}
