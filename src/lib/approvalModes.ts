import type { ApprovalMode } from "./chatEvents";

export const APPROVAL_MODES: readonly ApprovalMode[] = ["ask", "ask_for_changes", "full_auto"];

export const MODE_LABELS: Record<ApprovalMode, string> = {
  ask: "Ask",
  ask_for_changes: "Ask for changes",
  full_auto: "Full auto",
};

export const MODE_HINTS: Record<ApprovalMode, string> = {
  ask: "Every action needs your OK, even looking.",
  ask_for_changes: "Looking is free. Changing things needs your OK.",
  full_auto: "Acts freely. Still asks before showing a secret, deleting an entry, or typing a secret somewhere else.",
};

export const FULL_AUTO_NOTE = "Actions run without asking. Always-ask actions still ask.";

export const THIS_ASSET_LABEL = "This asset";
export const THIS_ASSET_TOOLTIP = "Allow this kind of action on this asset for the rest of this chat";

/** Why a chat's normal question asked, from the mode that asked it; null when no mode is known. */
export function whyItAsked(mode: ApprovalMode | undefined): string | null {
  if (mode === "ask") return "This chat is in Ask, so every action needs your OK.";
  if (mode === "ask_for_changes") return "This chat is in Ask for changes, so changes need your OK.";
  return null;
}
