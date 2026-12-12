import { useState } from "react";
import { Badge, Button, TextInput } from "../../ui";
import ConfirmDialog from "../../common/ConfirmDialog";
import { formatDate } from "../../../lib/format";
import { HINT } from "../settings-styles";
import { editorLabel } from "../../../../electron/services/memory/memory-overview-model";
import { MEMORY_TEXT_MAX, memoryTextProblem } from "../../../../electron/services/memory/memory-model";
import type { OverviewMemory } from "../../../lib/memorySettings";
import { shownMemoryText } from "./memoryText";

interface MemoryItemProps {
  memory: OverviewMemory;
  /** The user may change it; a team viewer only reads. */
  canWrite: boolean;
  /** There is another vault it can move to. */
  canMove: boolean;
  onEdit: (text: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onMove: () => void;
}

/** One memory: its text, who saved it and when, and edit, move and delete for those who may. */
export default function MemoryItem({ memory, canWrite, canMove, onEdit, onDelete, onMove }: MemoryItemProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const problem = draft === null ? null : memoryTextProblem(draft.trim());

  const save = async () => {
    if (draft === null || problem !== null) return;
    setSaving(true);
    const saved = draft.trim() === memory.text ? true : await onEdit(draft.trim());
    setSaving(false);
    if (saved) setDraft(null);
  };

  return (
    <li data-cv-memory-item={memory.id} className="grid gap-1 border-b border-divider py-2 last:border-b-0">
      {draft === null ? (
        <p className="break-words text-body text-ink">{shownMemoryText(memory.text)}</p>
      ) : (
        <div className="grid gap-1">
          <TextInput
            aria-label="Memory text"
            value={draft}
            invalid={problem !== null}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
              if (e.key === "Escape") {
                e.stopPropagation();
                setDraft(null);
              }
            }}
          />
          <p className={HINT}>{problem ?? `${Array.from(draft).length} of ${MEMORY_TEXT_MAX} characters. One line.`}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={HINT}>
          Saved by {editorLabel(memory.author)}, {formatDate(memory.at)}
          {memory.about === "you" ? " · About you" : ""}
        </span>
        {memory.waitingForReview && <Badge tone="warning">Waiting for review</Badge>}
        <span className="flex-1" />
        {canWrite && draft === null && (
          <span className="flex items-center gap-1">
            <Button size="sm" variant="ghost" icon="pencil" onClick={() => setDraft(memory.text)}>
              Edit
            </Button>
            {canMove && (
              <Button size="sm" variant="ghost" icon="arrowRight" onClick={onMove}>
                Move
              </Button>
            )}
            <Button size="sm" variant="ghost-danger" icon="trash" onClick={() => setConfirming(true)}>
              Delete
            </Button>
          </span>
        )}
        {draft !== null && (
          <span className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={problem !== null} loading={saving} onClick={() => void save()}>
              Save
            </Button>
          </span>
        )}
      </div>
      {confirming && (
        <ConfirmDialog
          title="Delete this memory?"
          message={`"${shownMemoryText(memory.text)}" will be deleted for good, and no chat will use it.`}
          confirmLabel="Delete"
          variant="danger"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void onDelete();
          }}
        />
      )}
    </li>
  );
}

