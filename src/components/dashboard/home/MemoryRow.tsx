import { Button, COLOR_TRANSITION, cx, IconSlot, Tag } from "@conduit/design-system";
import type { HomeMemory } from "../../../lib/memoryHome";
import { formatRelativeTime } from "../relativeTime";

interface MemoryRowProps {
  memory: HomeMemory;
  /** Said only when several vaults are open. */
  vaultName: string | null;
  onUndo: () => void;
}

/** One memory an agent saved: its text, who saved it where and when, and Undo. */
export default function MemoryRow({ memory, vaultName, onUndo }: MemoryRowProps) {
  return (
    <div data-cv-memory-row={memory.id} className={cx("flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover", COLOR_TRANSITION)}>
      <IconSlot icon="bookmark" className="mt-0.5 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words text-body text-ink">{memory.text}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-meta text-ink-muted tabular-nums">
          <span>
            Memory · {memory.person ? `${memory.person}'s agent` : memory.agent}
            {vaultName ? ` · ${vaultName}` : ""} · {formatRelativeTime(memory.at)}
          </span>
          {memory.waitingForReview && <Tag tone="warning">Waiting for review</Tag>}
        </span>
      </span>
      <Button size="sm" variant="ghost" icon="restore" onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}
