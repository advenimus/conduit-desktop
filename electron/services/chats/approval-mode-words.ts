// The approval modes in words: each mode's name and one-line hint, and why a chat's question asked.
// Pure, so the desktop's chat and the host's answers to a paired phone read the same words.

import type { ApprovalMode } from '../ai/approval-mode-name.js';

export const APPROVAL_MODES: readonly ApprovalMode[] = ['ask', 'ask_for_changes', 'full_auto'];

export const MODE_LABELS: Readonly<Record<ApprovalMode, string>> = {
  ask: 'Ask',
  ask_for_changes: 'Ask for changes',
  full_auto: 'Full auto',
};

export const MODE_HINTS: Readonly<Record<ApprovalMode, string>> = {
  ask: 'Every action needs your OK, even looking.',
  ask_for_changes: 'Looking is free. Changing things needs your OK.',
  full_auto: 'Acts freely. Still asks before running a risky command, showing a secret, deleting an entry, or typing a secret somewhere else.',
};

export interface ModeOption {
  readonly value: ApprovalMode;
  readonly label: string;
  readonly hint: string;
}

/** The modes in the order the mode menu lists them, each with its name and hint. */
export function approvalModeOptions(): ModeOption[] {
  return APPROVAL_MODES.map((value) => ({ value, label: MODE_LABELS[value], hint: MODE_HINTS[value] }));
}

/** Why a chat's normal question asked, from the mode that asked it; null when no mode is known. */
export function whyItAsked(mode: ApprovalMode | null | undefined): string | null {
  if (mode === 'ask') return 'This chat is in Ask, so every action needs your OK.';
  if (mode === 'ask_for_changes') return 'This chat is in Ask for changes, so changes need your OK.';
  return null;
}
