// The mode names, hints and "why it asked" words are shared with the host, which sends them to a paired phone.
export { APPROVAL_MODES, MODE_LABELS, MODE_HINTS, whyItAsked } from "../../electron/services/chats/approval-mode-words";
export { ALLOW_FULL_AUTO_PLACE, modeUnderLock } from "../../electron/services/ai/full-auto-lock";
import type { ApprovalMode } from "../../electron/services/ai/approval-mode-name";
import { APPROVAL_MODES, MODE_LABELS } from "../../electron/services/chats/approval-mode-words";
import { isNewServer } from "../../electron/services/chats/question-words";
import { ALLOW_FULL_AUTO_PLACE, modeUnderLock } from "../../electron/services/ai/full-auto-lock";

export const FULL_AUTO_NOTE = "Actions run without asking. Always-ask actions still ask.";

/** A mode's name where it is set for later; it says so while Full auto is locked. */
export function modeLabel(mode: ApprovalMode, fullAutoAllowed: boolean): string {
  return modeUnderLock(mode, fullAutoAllowed) === mode ? MODE_LABELS[mode] : `${MODE_LABELS[mode]} (locked)`;
}

/** The modes as a list to pick from. While Full auto is locked its choice says so; only a setting already on it keeps it. */
export function modeChoices(current: ApprovalMode, fullAutoAllowed: boolean): { value: ApprovalMode; label: string; disabled: boolean }[] {
  return APPROVAL_MODES.map((value) => {
    const locked = modeUnderLock(value, fullAutoAllowed) !== value;
    return { value, label: modeLabel(value, fullAutoAllowed), disabled: locked && value !== current };
  });
}

/** Said by such a list while Full auto is locked: what a setting on it does meanwhile, and where to allow it. */
export function fullAutoLockedNote(current: ApprovalMode, place: string = ALLOW_FULL_AUTO_PLACE): string {
  return `Full auto is locked${current === "full_auto" ? ", so this runs as Ask for changes" : ""}. ${place}`;
}

/**
 * The answers to a question, named and weighted the same wherever it is asked (chat card, Needs you,
 * notice, window dialog). A normal question leads with Allow once; an always-ask one leads with Deny,
 * so the careful answer is the one under the user's hand.
 */
export const ALLOW_ONCE_LABEL = "Allow once";
/** The first answer to a question: a new server is trusted from then on, so "once" would be wrong there. */
export function allowLabel(detail: { readonly type: string; readonly reason?: string }): string {
  return isNewServer(detail) ? "Trust and connect" : ALLOW_ONCE_LABEL;
}
export const DENY_LABEL = "Deny";
export function answerVariants(always: boolean): { allow: "primary" | "secondary"; deny: "primary" | "secondary" } {
  return always ? { allow: "secondary", deny: "primary" } : { allow: "primary", deny: "secondary" };
}

export const THIS_ASSET_LABEL = "This asset";
export const THIS_ASSET_TOOLTIP = "Allow this kind of action on this asset for the rest of this chat";
