import { useState } from "react";
import { Button, Callout } from "@conduit/design-system";
import ConfirmDialog from "../common/ConfirmDialog";
import { toast } from "../common/Toast";
import { useChatStore } from "../../stores/chatStore";

const NOTICE = "mt-3";

function plural(n: number, word: string): string {
  return n === 1 ? `1 saved ${word} is` : `${n} saved ${word}s are`;
}

/** Says when chats are not being saved on this computer, or saved chats can't be read. */
export default function SavedChatsNotice() {
  const saving = useChatStore((s) => s.saving);
  const startOverSaved = useChatStore((s) => s.startOverSaved);
  const [confirming, setConfirming] = useState(false);
  if (!saving) return null;

  const startOver = async () => {
    setConfirming(false);
    try {
      await startOverSaved();
      toast.success("Saved chats deleted", "New chats are saved again.");
    } catch (err) {
      console.error("[chat] could not start over", err);
      toast.error("Could not delete the saved chats");
    }
  };

  const damaged = saving.damaged > 0 && <p>{plural(saving.damaged, "chat")} damaged and can't be shown.</p>;

  if (saving.status === "not_saved") {
    return (
      <Callout data-cv-chat-saving="not_saved" tone="warning" className={NOTICE}>
        Chats can't be saved because this computer's secure storage is not available. New chats are kept until Conduit
        quits. Chats saved earlier are not lost, and opening Conduit again may bring them back.
      </Callout>
    );
  }
  if (saving.status === "unreadable") {
    return (
      <>
        <Callout
          data-cv-chat-saving="unreadable"
          tone="warning"
          className={NOTICE}
          actions={
            <Button size="sm" onClick={() => setConfirming(true)}>
              Delete saved chats and start over
            </Button>
          }
        >
          Chats saved earlier can't be read on this computer, so they are kept as they are. New chats are kept until
          Conduit quits.
        </Callout>
        {confirming && (
          <ConfirmDialog
            title="Delete saved chats?"
            message="The chats saved earlier can't be read on this computer and will be deleted. Chats from this session are saved again."
            confirmLabel="Delete"
            variant="danger"
            onConfirm={() => void startOver()}
            onCancel={() => setConfirming(false)}
          />
        )}
      </>
    );
  }
  return damaged ? (
    <Callout data-cv-chat-saving="damaged" tone="warning" className={NOTICE}>
      {damaged}
    </Callout>
  ) : null;
}
