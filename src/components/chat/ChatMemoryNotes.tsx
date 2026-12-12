import { Button, IconSlot, cx } from "../ui";
import type { ChatMessage } from "../../lib/chatEvents";
import { HOME_OFFER_NAME, memoriesLoadedLines, type TidiedChange } from "../../lib/memory";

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

type MemoryMessage = Extract<ChatMessage, { role: "memory" }>;

function UndoSlot({ message, onUndo }: { message: MemoryMessage; onUndo?: (note: string) => void }) {
  if (message.undone) return <span className="shrink-0 text-ink-faint">Undone</span>;
  if (!onUndo) return null;
  return (
    <Button size="sm" variant="ghost" icon="restore" onClick={() => onUndo(message.note)}>
      Undo
    </Button>
  );
}

/** "Memory saved" (or changed, or forgotten, or "Memories tidied") with the memory's text, its vault and Undo. */
export function MemoryNote({ message, onUndo }: { message: MemoryMessage; onUndo?: (note: string) => void }) {
  const { change, undone } = message;
  if (change.action === "tidied") return <TidiedNote message={message} change={change} onUndo={onUndo} />;
  return (
    <div data-cv-chat-memory={change.action} className="flex items-start gap-2 self-stretch rounded border border-card-border bg-well px-3 py-2 text-label">
      <IconSlot icon="sparkles" size={12} className="mt-1 shrink-0 text-ink-faint" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-ink-secondary">
          {TITLES[change.action]} <span className="text-ink-faint">in {change.vault.name}</span>
        </span>
        <span className={cx("break-words text-ink", (undone || change.action === "forgotten") && "line-through text-ink-muted")}>{change.text}</span>
      </div>
      <UndoSlot message={message} onUndo={onUndo} />
    </div>
  );
}

/** One tidy: what was merged into what and what was dropped, with the one Undo for all of it. */
function TidiedNote({ message, change, onUndo }: { message: MemoryMessage; change: TidiedChange; onUndo?: (note: string) => void }) {
  const struck = cx("break-words line-through text-ink-muted");
  return (
    <div data-cv-chat-memory="tidied" className="flex items-start gap-2 self-stretch rounded border border-card-border bg-well px-3 py-2 text-label">
      <IconSlot icon="sparkles" size={12} className="mt-1 shrink-0 text-ink-faint" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-ink-secondary">Memories tidied</span>
        {change.merged.map((merge) => (
          <div key={merge.memory_id} data-cv-memory-merged="" className="flex flex-col gap-0.5">
            <span className="text-ink-faint">Merged in {merge.vault.name}</span>
            {merge.absorbed.map((gone) => (
              <span key={gone.memory_id} className={struck}>
                {gone.text}
              </span>
            ))}
            <span className="break-words text-ink">{merge.text}</span>
          </div>
        ))}
        {change.dropped.map((gone) => (
          <div key={gone.memory_id} data-cv-memory-dropped="" className="flex flex-col gap-0.5">
            <span className="text-ink-faint">Dropped from {gone.vault.name}</span>
            <span className={struck}>{gone.text}</span>
          </div>
        ))}
      </div>
      <UndoSlot message={message} onUndo={onUndo} />
    </div>
  );
}

type OfferMessage = Extract<ChatMessage, { role: "memory_offer" }>;

export interface MemoryOfferActions {
  /** Create: opens the new personal vault dialog; the vault becomes the memory home. */
  onCreate: (offer: string) => void;
  /** Not now: no more offers in this chat. */
  onDecline: (offer: string) => void;
}

/** The card that offers a small personal vault for memories about the user, and the line it leaves once answered. */
export function MemoryOfferCard({ message, actions }: { message: OfferMessage; actions?: MemoryOfferActions }) {
  const { status, offer } = message;
  if (status !== "open") {
    return (
      <div data-cv-chat-memory-offer={status} className="flex items-center gap-2 self-stretch text-meta text-ink-faint">
        <IconSlot icon="sparkles" size={12} />
        {status === "created" ? `Memories about you are kept in the vault "${HOME_OFFER_NAME}".` : "No memories about you in this chat."}
      </div>
    );
  }
  return (
    <div data-cv-chat-memory-offer="open" className="flex items-start gap-2 self-stretch rounded border border-card-border bg-well px-3 py-2 text-label">
      <IconSlot icon="sparkles" size={12} className="mt-1 shrink-0 text-ink-faint" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-ink">Keep memories about you in a small personal vault?</span>
        <span className="text-ink-faint">Your agent can then remember how you like to work. It stays in a vault only you can open.</span>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="primary" onClick={() => actions.onCreate(offer)}>
            Create
          </Button>
          <Button size="sm" variant="ghost" onClick={() => actions.onDecline(offer)}>
            Not now
          </Button>
        </div>
      )}
    </div>
  );
}
