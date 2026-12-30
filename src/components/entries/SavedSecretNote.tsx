import type { SecretDraft } from "../../lib/savedSecret";
import { clearSecret, undoClear } from "../../lib/savedSecret";
import { Button } from "@conduit/design-system";

interface SavedSecretNoteProps {
  draft: SecretDraft;
  /** What is saved, in words: "password", "private key", "one-time password". */
  what: string;
  onChange: (draft: SecretDraft) => void;
}

// The link button is taller than the line, so it reaches past it and leaves the line as high as any hint.
const LINE_WITH_LINK = "mt-1 flex flex-wrap items-center gap-x-1.5 text-meta text-ink-muted";

/** Under a secret field: a saved value is never shown; the user types a new one or removes it. */
export default function SavedSecretNote({ draft, what, onChange }: SavedSecretNoteProps) {
  if (!draft.saved) return null;
  if (draft.cleared) {
    return (
      <p data-cv-saved-secret="cleared" className={LINE_WITH_LINK}>
        The saved {what} will be removed when you save.
        <Button variant="link" size="sm" onClick={() => onChange(undoClear(draft))} className="-my-1">Undo</Button>
      </p>
    );
  }
  if (draft.typed !== "") {
    return <p data-cv-saved-secret="replaced" className="mt-1 text-meta text-ink-muted">Replaces the saved {what} when you save.</p>;
  }
  return (
    <p data-cv-saved-secret="kept" className={LINE_WITH_LINK}>
      A {what} is saved. Type a new one to replace it.
      <Button variant="link" size="sm" onClick={() => onChange(clearSecret(draft))} className="-my-1">Remove</Button>
    </p>
  );
}
