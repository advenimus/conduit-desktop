import SignOutConfirm from "../auth/SignOutConfirm";
import ConfirmDialog from "../common/ConfirmDialog";
import { toast } from "../common/Toast";
import KeyboardShortcutsDialog from "./KeyboardShortcutsDialog";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { mySessionCount } from "../../lib/menuActions";
import { useAuthStore } from "../../stores/authStore";
import { useMenuDialogStore } from "../../stores/menuDialogStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";

const plural = (n: number) => `${n} ${n === 1 ? "session" : "sessions"}`;

async function closeMySessions(): Promise<void> {
  try {
    const answer = await invoke<{ closed: number } | null>("sessions_close_mine");
    toast.info(answer && answer.closed > 0 ? `${plural(answer.closed)} closed` : "You have no sessions open");
  } catch (err) {
    toast.error("Could not close your sessions", errorText(err, "Try again."));
  }
}

/** The questions and lists the menu opens: Sign Out, Close My Sessions and Keyboard Shortcuts. */
export default function MenuDialogs() {
  const open = useMenuDialogStore((s) => s.open);
  const close = useMenuDialogStore((s) => s.close);
  const sessions = useOpenSessionsStore((s) => s.sessions);
  if (open === "sign_out") {
    return (
      <SignOutConfirm
        onCancel={close}
        onConfirm={() => {
          close();
          void useAuthStore.getState().signOut();
        }}
      />
    );
  }
  if (open === "close_my_sessions") {
    const mine = mySessionCount(sessions);
    return (
      <ConfirmDialog
        title={`Close ${plural(mine)}?`}
        message="This closes the sessions you opened yourself. Sessions that chats and external agents opened stay open."
        confirmLabel="Close sessions"
        cancelLabel="Keep them open"
        variant="danger"
        closeOnEscape
        onCancel={close}
        onConfirm={() => {
          close();
          void closeMySessions();
        }}
      />
    );
  }
  if (open === "keyboard_shortcuts") return <KeyboardShortcutsDialog onClose={close} />;
  return null;
}
