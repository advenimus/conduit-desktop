import { useState } from "react";
import { Badge, Button } from "../../ui";
import ConfirmDialog from "../../common/ConfirmDialog";
import { formatDate } from "../../../lib/format";
import { HINT, SECTION_LABEL } from "../settings-styles";
import { editorLabel } from "../../../../electron/services/memory/memory-overview-model";
import type { MemorySettings, OverviewMemory, OverviewVault } from "../../../lib/memorySettings";
import { shownMemoryText } from "./memoryText";

interface Waiting {
  vault: OverviewVault;
  memory: OverviewMemory;
}

/** Team memories an agent wrote or changed that no person kept yet, in vaults the user may change. */
export function waitingForReview(vaults: readonly OverviewVault[]): Waiting[] {
  return vaults
    .filter((vault) => vault.kind === "team" && vault.canWrite && !vault.locked)
    .flatMap((vault) => vault.memories.filter((memory) => memory.waitingForReview).map((memory) => ({ vault, memory })));
}

interface RowProps extends Waiting {
  api: Pick<MemorySettings, "keep" | "undoReview" | "remove">;
}

function ReviewRow({ vault, memory, api }: RowProps) {
  const [confirming, setConfirming] = useState(false);
  const changed = typeof memory.keptText === "string";
  return (
    <li data-cv-review-item={memory.id} className="grid gap-1 border-b border-divider py-2 last:border-b-0">
      <p className="break-words text-body text-ink">{shownMemoryText(memory.text)}</p>
      <p className={HINT}>
        {changed ? `Chats still use: ${shownMemoryText(memory.keptText ?? "")}` : "No chat uses it until you keep it."}
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={HINT}>
          {vault.name} · Saved by {editorLabel(memory.author)}, {formatDate(memory.at)}
        </span>
        <span className="flex-1" />
        <span className="flex items-center gap-1">
          <Button size="sm" variant="primary" icon="check" onClick={() => void api.keep(vault.id, memory.id, memory.at)}>
            Keep
          </Button>
          {changed ? (
            <Button size="sm" variant="ghost" icon="restore" onClick={() => void api.undoReview(vault.id, memory.id)}>
              Undo
            </Button>
          ) : (
            <Button size="sm" variant="ghost-danger" icon="trash" onClick={() => setConfirming(true)}>
              Delete
            </Button>
          )}
        </span>
      </div>
      {confirming && (
        <ConfirmDialog
          title="Delete this memory?"
          message={`"${shownMemoryText(memory.text)}" will be deleted for good, and no chat will use it.`}
          confirmLabel="Delete"
          variant="danger"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void api.remove(vault.id, memory.id);
          }}
        />
      )}
    </li>
  );
}

/**
 * The To review list (spec M4.5): what agents saved or changed in team vaults that no person kept.
 * A new memory is loaded into no chat; for a change, chats load its last kept text. Keep is for the
 * whole team. Only a vault's editors and admins see it.
 */
export default function MemoryReviewList({ vaults, api }: { vaults: readonly OverviewVault[]; api: Pick<MemorySettings, "keep" | "undoReview" | "remove"> }) {
  const waiting = waitingForReview(vaults);
  if (waiting.length === 0) return null;
  return (
    <section data-cv-memory-review="" className="grid gap-2 py-3">
      <div className="flex items-center gap-2">
        <h3 className={SECTION_LABEL}>To review</h3>
        <Badge tone="warning">{waiting.length}</Badge>
      </div>
      <p className={HINT}>Agents saved or changed these team memories. Keep one to use it in every member's chats.</p>
      <ul>
        {waiting.map(({ vault, memory }) => (
          <ReviewRow key={`${vault.id}:${memory.id}`} vault={vault} memory={memory} api={api} />
        ))}
      </ul>
    </section>
  );
}
