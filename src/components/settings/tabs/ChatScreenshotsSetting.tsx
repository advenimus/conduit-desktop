import { useEffect, useState } from "react";
import { invoke } from "../../../lib/electron";
import { Button, SettingsRow } from "@conduit/design-system";
import ConfirmDialog from "../../common/ConfirmDialog";
import { toast } from "../../common/Toast";
import { useChatStore } from "../../../stores/chatStore";

function savedLine(count: number | null): string {
  if (count === null) return "";
  if (count === 0) return "No screenshots saved";
  return count === 1 ? "1 screenshot saved" : `${count} screenshots saved`;
}

/** What saved chat screenshots can show, how many are kept, and a way to delete them all now. */
export default function ChatScreenshotsSetting() {
  const [count, setCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);

  const refresh = () =>
    invoke<{ count: number }>("chat_screenshots_count")
      .then((answer) => setCount(typeof answer?.count === "number" ? answer.count : null))
      .catch((err) => console.warn("[settings] could not count saved screenshots", err));

  useEffect(() => {
    void refresh();
  }, []);

  const deleteAll = async () => {
    setConfirming(false);
    try {
      const { deleted } = await invoke<{ deleted: number }>("chat_screenshots_delete");
      useChatStore.getState().dropScreenshots();
      toast.success(deleted === 1 ? "Deleted 1 screenshot" : `Deleted ${deleted} screenshots`);
    } catch (err) {
      console.error("[settings] could not delete saved screenshots", err);
      toast.error("Could not delete the screenshots");
    }
    await refresh();
  };

  const line = savedLine(count);
  return (
    // The live tests read the count and the button through this hook.
    <SettingsRow
      data-cv-chat-screenshots-setting=""
      title="Screenshots in chats"
      control={
        <Button size="sm" disabled={count === 0} onClick={() => setConfirming(true)}>
          Delete screenshots now
        </Button>
      }
      description="Conduit keeps its copy encrypted for 30 days. Claude Code and Codex keep the screenshots in their own chat history, which Conduit leaves alone."
    >
      {(line || confirming) && (
        <>
          {line && <p className="text-meta text-ink-muted tabular-nums">{line}</p>}
          {confirming && (
            <ConfirmDialog
              title="Delete saved screenshots?"
              message="Conduit's copy of every screenshot in your chats on this computer is deleted. The chats stay. Claude Code and Codex keep the screenshots in their own chat history."
              confirmLabel="Delete"
              variant="danger"
              onConfirm={() => void deleteAll()}
              onCancel={() => setConfirming(false)}
            />
          )}
        </>
      )}
    </SettingsRow>
  );
}
