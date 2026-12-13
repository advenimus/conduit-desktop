// The mode names, hints and "why it asked" words are shared with the host, which sends them to a paired phone.
export { APPROVAL_MODES, MODE_LABELS, MODE_HINTS, whyItAsked } from "../../electron/services/chats/approval-mode-words";

export const FULL_AUTO_NOTE = "Actions run without asking. Always-ask actions still ask.";

/**
 * The answers to a question, named and weighted the same wherever it is asked (chat card, Needs you,
 * notice, window dialog). A normal question leads with Allow once; an always-ask one leads with Deny,
 * so the careful answer is the one under the user's hand.
 */
export const ALLOW_ONCE_LABEL = "Allow once";
export const DENY_LABEL = "Deny";
export function answerVariants(always: boolean): { allow: "primary" | "secondary"; deny: "primary" | "secondary" } {
  return always ? { allow: "secondary", deny: "primary" } : { allow: "primary", deny: "secondary" };
}

export const THIS_ASSET_LABEL = "This asset";
export const THIS_ASSET_TOOLTIP = "Allow this kind of action on this asset for the rest of this chat";
