import { useState } from "react";
import { Badge, Button, Callout } from "../../ui";
import { HINT, SECTION_LABEL } from "../settings-styles";
import { LOAD_CAP as MEMORY_LOAD_CAP } from "../../../../electron/services/memory/memory-rank";
import type { MemorySettings, OverviewVault } from "../../../lib/memorySettings";
import MemoryItem from "./MemoryItem";
import MoveMemoryDialog from "./MoveMemoryDialog";

interface MemoryVaultGroupProps {
  vault: OverviewVault;
  api: Pick<MemorySettings, "edit" | "remove" | "move">;
  /** Open, unlocked vaults the user can write. */
  moveTargets: readonly { id: string; name: string }[];
}

function Warning({ vault }: { vault: OverviewVault }) {
  return (
    <Callout tone="warning" data-cv-memory-over-cap="">
      The memories in {vault.name} add up to {vault.kept.toLocaleString()} characters. A chat loads at most {MEMORY_LOAD_CAP.toLocaleString()}, most used and newest
      first, so some are left out. Delete or merge the ones you don't need.
    </Callout>
  );
}

/** One open vault's memories, with edit, move and delete where the user may change them. */
export default function MemoryVaultGroup({ vault, api, moveTargets }: MemoryVaultGroupProps) {
  const [moving, setMoving] = useState<string | null>(null);
  const targets = moveTargets.filter((t) => t.id !== vault.id);
  const movingMemory = vault.memories.find((m) => m.id === moving);

  return (
    <section data-cv-memory-vault={vault.id} className="grid gap-2 py-3">
      <div className="flex items-center gap-2">
        <h3 className={SECTION_LABEL}>{vault.name}</h3>
        {vault.kind === "team" && <Badge tone="neutral">Team</Badge>}
        {!vault.canWrite && <Badge tone="neutral">Read only</Badge>}
      </div>
      {vault.overCap && <Warning vault={vault} />}
      {vault.memories.length === 0 ? (
        <p className={HINT}>No memories in this vault.</p>
      ) : (
        <ul>
          {vault.memories.map((memory) => (
            <MemoryItem
              key={memory.id}
              memory={memory}
              canWrite={vault.canWrite}
              canMove={targets.length > 0}
              onEdit={(text) => api.edit(vault.id, memory.id, text)}
              onDelete={() => api.remove(vault.id, memory.id)}
              onMove={() => setMoving(memory.id)}
            />
          ))}
        </ul>
      )}
      {vault.unreadable > 0 && (
        <p className={HINT}>
          {vault.unreadable === 1 ? "1 memory can't" : `${vault.unreadable} memories can't`} be opened with this vault's key, so {vault.unreadable === 1 ? "it isn't" : "they aren't"} listed.
        </p>
      )}
      {movingMemory && (
        <MoveMemoryDialog
          text={movingMemory.text}
          targets={targets}
          onCancel={() => setMoving(null)}
          onMove={(target) => {
            setMoving(null);
            void api.move(vault.id, movingMemory.id, target.id, target.name);
          }}
        />
      )}
    </section>
  );
}

interface LockedGroupProps {
  name: string;
  team: boolean;
  /** Not open at all, so it can be unlocked from here; otherwise it is held open but unavailable. */
  unlockable: boolean;
  onUnlock: () => void;
}

/** A vault whose memories can't be listed until it is unlocked. */
export function LockedMemoryGroup({ name, team, unlockable, onUnlock }: LockedGroupProps) {
  return (
    <section data-cv-memory-vault-locked={name} className="flex items-center gap-2 py-3">
      <h3 className={SECTION_LABEL}>{name}</h3>
      {team && <Badge tone="neutral">Team</Badge>}
      <span className={`${HINT} flex-1`}>{unlockable ? "Locked. Unlock it to see its memories." : "Not available right now."}</span>
      {unlockable && (
        <Button size="sm" variant="secondary" icon="lock" onClick={onUnlock}>
          Unlock
        </Button>
      )}
    </section>
  );
}
