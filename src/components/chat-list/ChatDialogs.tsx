import { useState } from "react";
import { Button, Dialog, FormField, TextInput } from "../ui";
import type { ChatListEntry } from "../../lib/chatGroups";

const NAME_MAX = 80;
const PROGRAM_NAMES = { claude: "Claude Code", codex: "Codex" } as const;
const TRAILING_PUNCTUATION = /[\s.,;:!?…]+$/;

/** A chat's name inside a sentence: set in semibold instead of quotes, without the closing stop its first message often ends in. */
export function ChatNameInline({ title }: { title: string }) {
  return <span className="font-semibold text-ink">{title.replace(TRAILING_PUNCTUATION, "") || title}</span>;
}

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
    <Dialog
      open
      title="Delete this chat?"
      onClose={onCancel}
      hideClose
      closeOnEscape
      width={448}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onDelete}>
            Delete
          </Button>
        </>
      }
    >
      <p className="text-ink-secondary">
        <ChatNameInline title={entry.title} /> stops and is removed from this computer. {program} keeps its own copy of the conversation.
      </p>
    </Dialog>
  );
}
