import { useState } from "react";
import { Button, Dialog, FormField, TextInput } from "../ui";
import ConfirmDialog from "../common/ConfirmDialog";
import type { ChatListEntry } from "../../lib/chatGroups";

const NAME_MAX = 80;
const PROGRAM_NAMES = { claude: "Claude Code", codex: "Codex" } as const;

export function RenameChatDialog({ entry, onRename, onCancel }: { entry: Pick<ChatListEntry, "title">; onRename: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(entry.title);
  return (
    <Dialog
      open
      title="Rename chat"
      onClose={onCancel}
      width={400}
      onSubmit={(e) => {
        e.preventDefault();
        onRename(name.trim());
      }}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            Rename
          </Button>
        </>
      }
    >
      <FormField label="Chat name" description="Leave it empty to name the chat by its first message.">
        <TextInput aria-label="Chat name" value={name} maxLength={NAME_MAX} autoFocus onChange={(e) => setName(e.target.value)} />
      </FormField>
    </Dialog>
  );
}

/** Deleting removes Conduit's saved copy only; the provider's program keeps its own history. */
export function DeleteChatDialog({ entry, onDelete, onCancel }: { entry: ChatListEntry; onDelete: () => void; onCancel: () => void }) {
  const program = PROGRAM_NAMES[entry.provider];
  return (
    <ConfirmDialog
      title="Delete this chat?"
      message={`"${entry.title}" is removed from this computer and stops if it is running. This cannot be undone. ${program} keeps its own copy of the conversation in its own history, which Conduit leaves alone.`}
      confirmLabel="Delete"
      variant="danger"
      closeOnEscape
      onConfirm={onDelete}
      onCancel={onCancel}
    />
  );
}
