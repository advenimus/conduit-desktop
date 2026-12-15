import { Tag, Button, InlineNote, cx } from "../ui";
import type { ChatMessage } from "../../lib/chatEvents";
import { HOME_OFFER_NAME, memoriesLoadedLines, type TidiedChange } from "../../lib/memory";

const MEMORY_ICON = "bookmark";

/** The line above the chat's first message: how many memories it got, and which vaults' were left out. */
export function MemoriesLine({ message }: { message: Extract<ChatMessage, { role: "memories" }> }) {
  const [first, ...rest] = memoriesLoadedLines(message);
  return (
    <div data-cv-chat-memories="" title="Conduit told the agent these memories with your first message." className="flex flex-col items-end self-end text-meta text-ink-muted">
      <InlineNote icon={MEMORY_ICON} className="min-h-6! text-meta!">
        {first}
      </InlineNote>
      {rest.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}

const TITLES = { saved: "Memory saved", edited: "Memory changed", forgotten: "Memory forgotten" } as const;

type MemoryMessage = Extract<ChatMessage, { role: "memory" }>;

function UndoSlot({ message, onUndo }: { message: MemoryMessage; onUndo?: (note: string) => void }) {
  if (message.undone) return <span className="text-meta text-ink-muted">Undone</span>;
  if (!onUndo) return null;
  return (
    <Button size="sm" variant="ghost" icon="undo" onClick={() => onUndo(message.note)}>
      Undo
    </Button>
  );
}

/** A team memory an agent saved or changed waits for a person: Keep sets it free for the whole team (spec M4.5). */
function reviewOf(message: MemoryMessage): "waiting" | "kept" | null {
  const { change } = message;
  if (change.action !== "saved" && change.action !== "edited") return null;
  if (!change.waiting || message.undone) return null;
  return message.kept ? "kept" : "waiting";
}

function ReviewState({ review, note, onKeep }: { review: "waiting" | "kept" | null; note: string; onKeep?: (note: string) => void }) {
  if (review === null) return null;
  if (review === "kept") return <span className="text-meta text-ink-muted">Kept</span>;
  return (
    <>
      <Tag tone="warning">Waiting for review</Tag>
      {onKeep && (
        <Button size="sm" variant="ghost" icon="check" onClick={() => onKeep(note)}>
          Keep
        </Button>
      )}
    </>
  );
}

interface MemoryNoteProps {
  message: MemoryMessage;
  onUndo?: (note: string) => void;
  onKeep?: (note: string) => void;
}

/** "Memory saved" (or changed, or forgotten, or "Memories tidied") with the memory's text, its vault, Keep when it waits for review, and Undo. */
export function MemoryNote({ message, onUndo, onKeep }: MemoryNoteProps) {
  const { change, undone } = message;
  if (change.action === "tidied") return <TidiedNote message={message} change={change} onUndo={onUndo} />;
  const review = reviewOf(message);
  return (
    <div data-cv-chat-memory={change.action} className="flex flex-col">
      <InlineNote
        icon={MEMORY_ICON}
        action={
          <>
            <ReviewState review={review} note={message.note} onKeep={onKeep} />
            <UndoSlot message={message} onUndo={onUndo} />
          </>
        }
      >
        {TITLES[change.action]} in {change.vault.name}
      </InlineNote>
      <p className={cx("pl-6 text-body wrap-anywhere", undone || change.action === "forgotten" ? "text-ink-muted line-through" : "text-ink-secondary")}>{change.text}</p>
    </div>
  );
}

const STRUCK = "wrap-anywhere text-ink-muted line-through";

/** One tidy: what was merged into what and what was dropped, with the one Undo for all of it. */
function TidiedNote({ message, change, onUndo }: { message: MemoryMessage; change: TidiedChange; onUndo?: (note: string) => void }) {
  return (
    <div data-cv-chat-memory="tidied" className="flex flex-col">
      <InlineNote icon={MEMORY_ICON} action={<UndoSlot message={message} onUndo={onUndo} />}>
        Memories tidied
      </InlineNote>
      <div className="flex flex-col gap-2 pl-6 text-body">
        {change.merged.map((merge) => (
          <div key={merge.memory_id} data-cv-memory-merged="" className="flex flex-col">
            <span className="text-meta text-ink-muted">Merged in {merge.vault.name}</span>
            {merge.absorbed.map((gone) => (
              <span key={gone.memory_id} className={STRUCK}>
                {gone.text}
              </span>
            ))}
            <span className="wrap-anywhere text-ink-secondary">{merge.text}</span>
          </div>
        ))}
        {change.dropped.map((gone) => (
          <div key={gone.memory_id} data-cv-memory-dropped="" className="flex flex-col">
            <span className="text-meta text-ink-muted">Dropped from {gone.vault.name}</span>
            <span className={STRUCK}>{gone.text}</span>
          </div>
        ))}
      </div>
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

/** The offer of a small personal vault for memories about the user, and the line it leaves once answered. */
export function MemoryOfferCard({ message, actions }: { message: OfferMessage; actions?: MemoryOfferActions }) {
  const { status, offer } = message;
  if (status !== "open") {
    return (
      <InlineNote data-cv-chat-memory-offer={status} icon={MEMORY_ICON}>
        {status === "created" ? `Memories about you are kept in the vault "${HOME_OFFER_NAME}".` : "No memories about you in this chat."}
      </InlineNote>
    );
  }
  return (
    <div data-cv-chat-memory-offer="open" className="flex flex-col">
      <InlineNote
        icon={MEMORY_ICON}
        className="text-ink-secondary!"
        action={
          actions && (
            <>
              <Button size="sm" onClick={() => actions.onCreate(offer)}>
                Create
              </Button>
              <Button size="sm" variant="ghost" onClick={() => actions.onDecline(offer)}>
                Not now
              </Button>
            </>
          )
        }
      >
        Keep memories about you in a small personal vault?
      </InlineNote>
      <p className="pl-6 text-meta text-ink-muted">Your agent can then remember how you like to work. Only you can open the vault.</p>
    </div>
  );
}
