import { Button, Dialog } from "../ui";
import { useLockWarningStore, type ChatInVault } from "../../stores/lockWarningStore";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function outcome(chats: readonly ChatInVault[], all: boolean): string {
  const sessions = chats.some((c) => c.sessions.length > 0);
  const lock = all ? "If you lock them" : "If you lock it";
  const unlock = all ? "unlock the vaults again" : "unlock the vault again";
  if (chats.length === 1) {
    return `${lock}, ${sessions ? "those sessions close and " : ""}the chat pauses. It can carry on after you ${unlock}.`;
  }
  return `${lock}, ${sessions ? "those sessions close and " : ""}the chats pause. They can carry on after you ${unlock}.`;
}

function using(count: number, all: boolean): string {
  const place = all ? "your vaults" : "this vault";
  return count === 1 ? `1 chat is using ${place} right now.` : `${count} chats are using ${place} right now.`;
}

function unsaved(count: number, all: boolean): string {
  const place = all ? "your vaults" : "this vault";
  return count === 1 ? `1 article in ${place} has unsaved changes.` : `${count} articles in ${place} have unsaved changes.`;
}

function lost(all: boolean): string {
  return `If you lock ${all ? "them" : "it"}, those changes are lost.`;
}

/**
 * The warning before locking a vault that chats are using or that holds unsaved article changes: which
 * chats, their sessions in it, which articles, and what the lock does.
 */
export default function LockVaultWarning() {
  const asking = useLockWarningStore((s) => s.asking);
  if (!asking) return null;
  const { vaultName, chats, articles, answer } = asking;
  const all = vaultName === null;
  return (
    <Dialog
      open
      title={vaultName === null ? "Lock all vaults?" : `Lock ${vaultName}?`}
      onClose={() => answer(false)}
      closeOnEscape
      width={448}
      footer={
        <>
          <Button variant="secondary" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => answer(true)}>
            {chats.length > 0 ? `Lock and pause ${plural(chats.length, "chat", "chats")}` : "Lock and discard changes"}
          </Button>
        </>
      }
    >
      <div data-cv-lock-warning="" className="flex flex-col gap-3">
        {chats.length > 0 && (
          <>
            <p>{using(chats.length, all)}</p>
            <ul className="flex flex-col gap-2">
              {chats.map((c) => (
                <li key={c.chatId}>
                  <div className="truncate text-ink">{c.title}</div>
                  {c.sessions.length > 0 && (
                    <div className="text-meta text-ink-muted">
                      {plural(c.sessions.length, "session", "sessions")} open: {c.sessions.join(", ")}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <p>{outcome(chats, all)}</p>
          </>
        )}
        {articles.length > 0 && (
          <>
            <p>{unsaved(articles.length, all)}</p>
            <ul className="flex flex-col gap-2">
              {articles.map((name) => (
                <li key={name} className="truncate text-ink">
                  {name}
                </li>
              ))}
            </ul>
            <p>{lost(all)}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
