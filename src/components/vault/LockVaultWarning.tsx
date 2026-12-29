import { Fragment } from "react";
import { Button, Card, Dialog } from "@conduit/design-system";
import { useLockWarningStore, type ChatInVault } from "../../stores/lockWarningStore";
import { titleWhenCut } from "../../lib/cutTitle";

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

/** Names with commas between them. A line breaks between two names, not at the hyphen in "web-06". */
function Names({ names }: { names: readonly string[] }) {
  return names.map((name, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="inline-block max-w-full">
        {name}
        {i < names.length - 1 && ","}
      </span>
    </Fragment>
  ));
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
            <Card inset="none" className="shrink-0">
              <ul className="max-h-60 divide-y divide-hairline overflow-y-auto">
                {chats.map((c) => (
                  <li key={c.chatId} className="px-3 py-2">
                    <div className="truncate font-medium text-ink" onPointerEnter={titleWhenCut}>
                      {c.title}
                    </div>
                    {c.sessions.length > 0 && (
                      <div className="text-meta text-ink-muted">
                        {plural(c.sessions.length, "session", "sessions")} open: <Names names={c.sessions} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
            <p>{outcome(chats, all)}</p>
          </>
        )}
        {articles.length > 0 && (
          <>
            <p>{unsaved(articles.length, all)}</p>
            <Card inset="none" className="shrink-0">
              <ul className="max-h-60 divide-y divide-hairline overflow-y-auto">
                {articles.map((name) => (
                  <li key={name} className="truncate px-3 py-2 font-medium text-ink" onPointerEnter={titleWhenCut}>
                    {name}
                  </li>
                ))}
              </ul>
            </Card>
            <p>{lost(all)}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
