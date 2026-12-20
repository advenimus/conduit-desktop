import type { SecretDraft } from "../../lib/savedSecret";
import { clearSecret, undoClear } from "../../lib/savedSecret";
import { Button } from "../ui";

interface SavedSecretNoteProps {
  draft: SecretDraft;
  /** What is saved, in words: "password", "private key", "one-time password". */
  what: string;
  onChange: (draft: SecretDraft) => void;
}

/** Under a secret field: a saved value is never shown; the user types a new one or removes it. */
export default function SavedSecretNote({ draft, what, onChange }: SavedSecretNoteProps) {
  if (!draft.saved) return null;
  if (draft.cleared) {
    return (
      <p data-cv-saved-secret="cleared" className="mt-1 flex items-center gap-1 text-meta text-ink-muted">
        The saved {what} will be removed when you save.
        <Button variant="link" size="sm" onClick={() => onChange(undoClear(draft))}>Undo</Button>
      </p>
    );
  }
  if (draft.typed !== "") {
    return <p data-cv-saved-secret="replaced" className="mt-1 text-meta text-ink-muted">Replaces the saved {what} when you save.</p>;
  }
  return (
    <p data-cv-saved-secret="kept" className="mt-1 flex items-center gap-1 text-meta text-ink-muted">
      A {what} is saved. Type a new one to replace it.
      <Button variant="link" size="sm" onClick={() => onChange(clearSecret(draft))}>Remove</Button>
    </p>
  );
}
