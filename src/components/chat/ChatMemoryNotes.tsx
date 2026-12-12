import { Button, IconSlot, cx } from "../ui";
import type { ChatMessage } from "../../lib/chatEvents";
import { memoriesLoadedLines } from "../../lib/memory";

/** The line above the chat's first message: how many memories it got, and which vaults' were left out. */
export function MemoriesLine({ message }: { message: Extract<ChatMessage, { role: "memories" }> }) {
  const [first, ...rest] = memoriesLoadedLines(message);
  return (
    <div data-cv-chat-memories="" title="Conduit told the agent these memories with your first message." className="flex flex-col items-end gap-0.5 text-meta text-ink-faint">
      <span className="flex items-center gap-1">
        <IconSlot icon="sparkles" size={12} />
        {first}
      </span>
      {rest.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}

const TITLES = { saved: "Memory saved", edited: "Memory changed", forgotten: "Memory forgotten" } as const;

/** "Memory saved" (or changed, or forgotten) with the memory's text, its vault and Undo. */
export function MemoryNote({ message, onUndo }: { message: Extract<ChatMessage, { role: "memory" }>; onUndo?: (note: string) => void }) {
  const { change, undone } = message;
  return (
    <div data-cv-chat-memory={change.action} className="flex items-start gap-2 self-stretch rounded border border-card-border bg-well px-3 py-2 text-label">
      <IconSlot icon="sparkles" size={12} className="mt-1 shrink-0 text-ink-faint" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-ink-secondary">
          {TITLES[change.action]} <span className="text-ink-faint">in {change.vault.name}</span>
        </span>
        <span className={cx("break-words text-ink", (undone || change.action === "forgotten") && "line-through text-ink-muted")}>{change.text}</span>
      </div>
      {undone ? (
        <span className="shrink-0 text-ink-faint">Undone</span>
      ) : (
        onUndo && (
          <Button size="sm" variant="ghost" icon="restore" onClick={() => onUndo(message.note)}>
            Undo
          </Button>
        )
      )}
    </div>
  );
}
