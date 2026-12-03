import { Button, Dialog } from "../ui";
import { useLockWarningStore, type ChatInVault } from "../../stores/lockWarningStore";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function outcome(chats: readonly ChatInVault[]): string {
  const sessions = chats.some((c) => c.sessions.length > 0);
  if (chats.length === 1) {
    return `If you lock it, ${sessions ? "those sessions close and " : ""}the chat pauses. It can carry on after you unlock the vault again.`;
  }
  return `If you lock it, ${sessions ? "those sessions close and " : ""}the chats pause. They can carry on after you unlock the vault again.`;
}

/** The warning before locking a vault that chats are using: which chats, their sessions in it, and what the lock does. */
export default function LockVaultWarning() {
  const asking = useLockWarningStore((s) => s.asking);
  if (!asking) return null;
  const { vaultName, chats, answer } = asking;
  return (
    <Dialog
      open
      title={`Lock ${vaultName}?`}
      onClose={() => answer(false)}
      closeOnEscape
      width={448}
      footer={
        <>
          <Button variant="secondary" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button variant="primary" icon="lock" onClick={() => answer(true)}>
            Lock and pause {plural(chats.length, "chat", "chats")}
          </Button>
        </>
      }
    >
      <div data-cv-lock-warning="" className="flex flex-col gap-2.5 text-ink-muted">
        <p>{chats.length === 1 ? "1 chat is using this vault right now." : `${chats.length} chats are using this vault right now.`}</p>
        <ul className="flex flex-col gap-1.5">
          {chats.map((c) => (
            <li key={c.chatId} className="rounded-md border border-card-border bg-well px-3 py-2">
              <div className="truncate font-semibold text-ink">{c.title}</div>
              {c.sessions.length > 0 && (
                <div className="text-label text-ink-secondary">
                  {plural(c.sessions.length, "session", "sessions")} open: {c.sessions.join(", ")}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p>{outcome(chats)}</p>
      </div>
    </Dialog>
  );
}
