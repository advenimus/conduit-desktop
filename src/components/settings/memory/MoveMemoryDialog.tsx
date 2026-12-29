import { useState } from "react";
import { Button, Dialog, FormField, Select } from "@conduit/design-system";
import { shownMemoryText } from "./memoryText";

interface MoveMemoryDialogProps {
  text: string;
  /** Open, unlocked vaults the user can write, without the memory's own. */
  targets: readonly { id: string; name: string }[];
  onMove: (target: { id: string; name: string }) => void;
  onCancel: () => void;
}

/** Pick the vault a memory moves to. The text is sealed again with that vault's key, and its secrets move with it. */
export default function MoveMemoryDialog({ text, targets, onMove, onCancel }: MoveMemoryDialogProps) {
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const target = targets.find((t) => t.id === targetId);
  return (
    <Dialog
      open
      title="Move memory"
      description={`"${shownMemoryText(text)}"`}
      onClose={onCancel}
      hideClose
      closeOnEscape
      width={448}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!target} onClick={() => target && onMove(target)}>
            Move
          </Button>
        </>
      }
    >
      <FormField label="Move to" description="Any secrets in the memory move with it. Only vaults you can change are listed.">
        <Select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      </FormField>
    </Dialog>
  );
}
