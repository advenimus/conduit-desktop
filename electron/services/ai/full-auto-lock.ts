// The lock on Full auto: it is locked until the user allows it in Settings. Pure, so the window shows
// the same mode and says the same words as the main process, which decides.

import { CHATS_AND_AGENTS_PAGE } from '../settings-pages.js';
import type { ApprovalMode } from './approval-mode-name.js';

/** Where the "Allow Full auto" switch is. */
export const ALLOW_FULL_AUTO_PLACE = `Allow it in Settings, ${CHATS_AND_AGENTS_PAGE}.`;
export const FULL_AUTO_LOCKED = `Full auto is locked. ${ALLOW_FULL_AUTO_PLACE}`;

/** The mode that counts: while Full auto is locked, whatever is set to it runs as Ask for changes. */
export function modeUnderLock(mode: ApprovalMode, fullAutoAllowed: boolean): ApprovalMode {
  return mode === 'full_auto' && !fullAutoAllowed ? 'ask_for_changes' : mode;
}

/** The modes to offer where a locked one is left out, not shown as locked. */
export function modesUnderLock<T extends { readonly value: ApprovalMode }>(modes: readonly T[], fullAutoAllowed: boolean): T[] {
  return modes.filter((m) => modeUnderLock(m.value, fullAutoAllowed) === m.value);
}
