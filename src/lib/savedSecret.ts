/**
 * A saved secret in an editor. The window never loads the saved value: it knows only that one is
 * saved, and the user types a new one or clears it.
 */

export interface SecretDraft {
  readonly saved: boolean;
  readonly typed: string;
  readonly cleared: boolean;
}

export const NO_SECRET: SecretDraft = { saved: false, typed: "", cleared: false };

export function savedSecret(saved: boolean): SecretDraft {
  return { saved, typed: "", cleared: false };
}

export function typeSecret(draft: SecretDraft, typed: string): SecretDraft {
  return { ...draft, typed };
}

export function clearSecret(draft: SecretDraft): SecretDraft {
  return { ...draft, typed: "", cleared: true };
}

export function undoClear(draft: SecretDraft): SecretDraft {
  return { ...draft, cleared: false };
}

/** Whether the entry will have this secret after a save. */
export function hasSecret(draft: SecretDraft): boolean {
  return draft.typed !== "" || (draft.saved && !draft.cleared);
}

/** What a save sends: the typed value, undefined to keep the saved one, or null for none. */
export function secretUpdate(draft: SecretDraft): string | null | undefined {
  if (draft.typed !== "") return draft.typed;
  return draft.saved && !draft.cleared ? undefined : null;
}
