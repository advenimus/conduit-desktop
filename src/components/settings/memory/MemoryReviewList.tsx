import { useState } from "react";
import { Tag, Button } from "@conduit/design-system";
import ConfirmDialog from "../../common/ConfirmDialog";
import { formatDate } from "../../../lib/format";
import { CAPTION, HINT } from "../settings-styles";
import { SettingsSection } from "../SettingsSection";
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
    <li data-cv-review-item={memory.id} className="grid gap-1 border-b border-hairline py-3 last:border-b-0">
      <p className="wrap-anywhere text-body text-ink">{shownMemoryText(memory.text)}</p>
      <p className={`wrap-anywhere ${HINT}`}>
        {changed ? `Chats still use: ${shownMemoryText(memory.keptText ?? "")}` : "No chat uses it until you keep it."}
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`min-w-0 wrap-anywhere ${CAPTION}`}>
          {vault.name} · Saved by {editorLabel(memory.author)}, {formatDate(memory.at)}
        </span>
        <span className="flex-1" />
        <span className="-mr-2 flex items-center gap-1">
          <Button size="sm" onClick={() => void api.keep(vault.id, memory.id, memory.at)}>
            Keep
          </Button>
          {changed ? (
            <Button size="sm" variant="ghost" onClick={() => void api.undoReview(vault.id, memory.id)}>
              Undo
            </Button>
          ) : (
            <Button size="sm" variant="ghost-danger" onClick={() => setConfirming(true)}>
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
 * The To review list: what agents saved or changed in team vaults that no person kept.
 * A new memory is loaded into no chat; for a change, chats load its last kept text. Keep is for the
 * whole team. Only a vault's editors and admins see it.
 */
export default function MemoryReviewList({ vaults, api }: { vaults: readonly OverviewVault[]; api: Pick<MemorySettings, "keep" | "undoReview" | "remove"> }) {
  const waiting = waitingForReview(vaults);
  if (waiting.length === 0) return null;
  return (
    <SettingsSection
      data-cv-memory-review=""
      title="To review"
      description="Agents saved or changed these team memories; keep one to use it in every member's chats."
      actions={<Tag tone="warning" className="mr-1.5 tabular-nums">{waiting.length}</Tag>}
    >
      <ul>
        {waiting.map(({ vault, memory }) => (
          <ReviewRow key={`${vault.id}:${memory.id}`} vault={vault} memory={memory} api={api} />
        ))}
      </ul>
    </SettingsSection>
  );
}
