import { useState, type ReactNode } from "react";
import { Button, Checkbox, Dialog } from "@conduit/design-system";
import type { ChatListEntry } from "../../lib/chatGroups";
import { ChatNameInline } from "./ChatDialogs";

const PROGRAM_NAMES = { claude: "Claude Code", codex: "Codex" } as const;

function sessionsText(count: number): string {
  return count === 1 ? "1 open session" : `${count} open sessions`;
}

interface PutAwayProps {
  title: string;
  message: ReactNode;
  sessions: number;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: (closeSessions: boolean) => void;
  onCancel: () => void;
}

/** Archiving or deleting a chat closes the sessions it owns, unless the user keeps them as manual sessions. */
function PutAwayDialog({ title, message, sessions, confirmLabel, danger, onConfirm, onCancel }: PutAwayProps) {
  const [close, setClose] = useState(true);
  const one = sessions === 1;
  return (
    <Dialog
      open
      title={title}
      onClose={onCancel}
      hideClose
      closeOnEscape
      width={448}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={() => onConfirm(close)}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-ink-secondary">{message}</p>
      <Checkbox
        className="mt-3"
        checked={close}
        onChange={setClose}
        description={one ? "Left open, it stays open as a manual session." : "Left open, they stay open as manual sessions."}
      >
        {one ? "Close it now" : "Close them now"}
      </Checkbox>
    </Dialog>
  );
}

export function ArchiveChatDialog(props: { entry: ChatListEntry; sessions: number; onArchive: (closeSessions: boolean) => void; onCancel: () => void }) {
  return (
    <PutAwayDialog
      title="Archive this chat?"
      message={<><ChatNameInline title={props.entry.title} /> stops if it is running. Its agent has {sessionsText(props.sessions)}.</>}
      sessions={props.sessions}
      confirmLabel="Archive"
      onConfirm={props.onArchive}
      onCancel={props.onCancel}
    />
  );
}

/** Deleting removes Conduit's saved copy only; the provider's program keeps its own history. */
export function DeleteChatWithSessionsDialog(props: { entry: ChatListEntry; sessions: number; onDelete: (closeSessions: boolean) => void; onCancel: () => void }) {
  const program = PROGRAM_NAMES[props.entry.provider];
  return (
    <PutAwayDialog
      title="Delete this chat?"
      message={<><ChatNameInline title={props.entry.title} /> stops and is removed from this computer. {program} keeps its own copy of the conversation. Its agent has {sessionsText(props.sessions)}.</>}
      sessions={props.sessions}
      confirmLabel="Delete"
      danger
      onConfirm={props.onDelete}
      onCancel={props.onCancel}
    />
  );
}
