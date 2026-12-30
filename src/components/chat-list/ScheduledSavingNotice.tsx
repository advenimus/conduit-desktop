import { useState } from "react";
import { Button, Callout } from "@conduit/design-system";
import ConfirmDialog from "../common/ConfirmDialog";
import { toast } from "../common/Toast";
import { useScheduledChatsStore } from "../../stores/scheduledChatsStore";

const NOTICE = "mx-3 mt-2";

/** Says when scheduled chats are not saved on this computer, or the saved ones can't be read. */
export default function ScheduledSavingNotice() {
  const saving = useScheduledChatsStore((s) => s.saving);
  const [confirming, setConfirming] = useState(false);

  const startOver = async () => {
    setConfirming(false);
    try {
      await useScheduledChatsStore.getState().startOver();
      toast.success("Saved scheduled chats deleted", "New scheduled chats are saved again.");
    } catch (err) {
      console.error("[scheduled] could not start over", err);
      toast.error("Could not delete the saved scheduled chats");
    }
  };

  if (saving === "write_failed") {
    return (
      <Callout data-cv-scheduled-saving="write_failed" tone="warning" size="sm" className={NOTICE}>
        Conduit could not save scheduled chats. Check the disk and retry your changes. Due runs will retry automatically.
      </Callout>
    );
  }
  if (saving === "not_saved") {
    return (
      <Callout data-cv-scheduled-saving="not_saved" tone="warning" size="sm" className={NOTICE}>
        Scheduled chats can't be saved because this computer's secure storage is not available. New ones are kept until
        Conduit quits. Ones saved earlier are not lost, and opening Conduit again may bring them back.
      </Callout>
    );
  }
  if (saving !== "unreadable") return null;
  return (
    <>
      <Callout
        data-cv-scheduled-saving="unreadable"
        tone="warning"
        size="sm"
        className={NOTICE}
        actions={
          <Button size="sm" onClick={() => setConfirming(true)}>
            Delete and start over
          </Button>
        }
      >
        Scheduled chats saved earlier can't be read on this computer, so they are kept as they are. New ones are kept
        until Conduit quits.
      </Callout>
      {confirming && (
        <ConfirmDialog
          title="Delete saved scheduled chats?"
          message="The scheduled chats saved earlier can't be read on this computer and will be deleted. The ones made in this session are saved again."
          confirmLabel="Delete"
          variant="danger"
          onConfirm={() => void startOver()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}
