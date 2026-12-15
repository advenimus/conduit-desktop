import { useState } from "react";
import { Tag, Button, Callout } from "../../ui";
import { HINT } from "../settings-styles";
import { SettingsSection } from "../SettingsSection";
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
    <Callout tone="warning" data-cv-memory-over-cap="" className="mb-2">
      These memories add up to {vault.kept.toLocaleString()} characters and a chat loads at most {MEMORY_LOAD_CAP.toLocaleString()}, so delete or merge the
      ones you don't need.
    </Callout>
  );
}

/** One open vault's memories, with edit, move and delete where the user may change them. */
export default function MemoryVaultGroup({ vault, api, moveTargets }: MemoryVaultGroupProps) {
  const [moving, setMoving] = useState<string | null>(null);
  const targets = moveTargets.filter((t) => t.id !== vault.id);
  const movingMemory = vault.memories.find((m) => m.id === moving);

  return (
    <SettingsSection data-cv-memory-vault={vault.id} title={vault.name} actions={<VaultTags team={vault.kind === "team"} readOnly={!vault.canWrite} />}>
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
    </SettingsSection>
  );
}

function VaultTags({ team, readOnly }: { team: boolean; readOnly: boolean }) {
  if (!team && !readOnly) return null;
  return (
    <span className="flex items-center gap-1">
      {team && <Tag tone="neutral">Team</Tag>}
      {readOnly && <Tag tone="neutral">Read only</Tag>}
    </span>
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
    <SettingsSection
      data-cv-memory-vault-locked={name}
      title={name}
      actions={
        <>
          <VaultTags team={team} readOnly={false} />
          {unlockable && (
            <Button size="sm" onClick={onUnlock}>
              Unlock
            </Button>
          )}
        </>
      }
    >
      <p className={HINT}>{unlockable ? "Locked. Unlock it to see its memories." : "Not available right now."}</p>
    </SettingsSection>
  );
}
