import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import EntryTree, { type TreeVault } from "../entries/EntryTree";
import { LockIcon } from "../../lib/icons";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { useVaultStore } from "../../stores/vaultStore";
import { isUnreportedId } from "../../stores/open-vault-list";
import { autoUnlockOnFor, useStartupVaultStore } from "../../stores/startupVaultStore";
import type { EntryMeta } from "../../types/entry";
import type { PanelVault } from "./panel-vaults";
import VaultSection from "./VaultSection";
import { bringToFront, expandKeyOf, lockSection, unlockSection, useVaultSections } from "./useVaultSections";
import { searchVaults, skippedNote } from "./vault-search";
import { trustRecordOf, useTrustStore } from "../../stores/trustStore";
import { toast } from "../common/Toast";
import { errorText } from "../../lib/errorText";

async function removeTrustOf(vaultId: string, name: string): Promise<void> {
  try {
    await useTrustStore.getState().remove(vaultId);
    toast.success(`${name} is no longer trusted`, "Agents must ask you to unlock it again.");
  } catch (err) {
    toast.error(`Could not stop trusting ${name}`, errorText(err, "Try again."));
  }
}

const TEAM_SYNC_TEXT: Readonly<Record<string, { text: string; attention: boolean }>> = {
  synced: { text: "Synced", attention: false },
  syncing: { text: "Syncing", attention: false },
  offline: { text: "Offline", attention: true },
  error: { text: "Sync error", attention: true },
};

async function openTeamVaultSettings(vaultId: string): Promise<void> {
  await bringToFront(vaultId);
  document.dispatchEvent(new CustomEvent("conduit:vault-settings", { detail: { tab: "members" } }));
}

function treeVault(vault: PanelVault): TreeVault | undefined {
  // A vault not reported yet has no id to name: its tree acts on the vault in front, as before.
  if (vault.vaultId === null || isUnreportedId(vault.vaultId)) return undefined;
  const id = vault.vaultId;
  return { id, kind: vault.kind, front: vault.front, expandKey: expandKeyOf(vault), name: vault.name, activate: () => bringToFront(id) };
}

function bringToFrontFrom(target: EventTarget, vault: PanelVault): void {
  const inTree = (target as Element).closest?.("[data-cv-vault-body], [data-cv-vault-hits]");
  if (inTree && vault.vaultId && !vault.front && !isUnreportedId(vault.vaultId)) void bringToFront(vault.vaultId);
}

/** Every open vault's entries, for the search; the front vault's come from the lists today's screens read. */
function useEntriesOf(): (vaultId: string) => readonly EntryMeta[] {
  const frontId = useVaultStore((s) => s.activeVaultId);
  const lists = useEntryStore(useShallow((s) => ({ entries: s.entries, hiddenEntries: s.hiddenEntries, folders: s.folders, byVault: s.byVault, shownVaultId: s.shownVaultId })));
  return useMemo(() => (vaultId: string) => vaultEntriesOf(lists, vaultId, frontId).entries, [lists, frontId]);
}

interface VaultListProps {
  searchQuery: string;
  showFavoritesOnly: boolean;
}

/** The panel's body: one section per vault, or while searching, the hits of every open vault. */
export default function VaultList({ searchQuery, showFavoritesOnly }: VaultListProps) {
  const { sections, collapsed, toggle } = useVaultSections();
  const entriesOf = useEntriesOf();
  // The open personal vaults that unlock by themselves at start, each by its id.
  const status = useStartupVaultStore((s) => s.status);
  const trusted = useTrustStore((s) => s.trusted);
  const teamAllowed = useTrustStore((s) => s.teamAllowed);
  const teamSyncStatus = useVaultStore((s) => s.teamSyncState?.status);
  const query = searchQuery.trim();

  if (query) {
    const found = searchVaults(sections, entriesOf, query, showFavoritesOnly);
    const note = skippedNote(found.skipped);
    return (
      <div data-cv-vault-search-results="" className="py-1">
        <div className="flex h-row items-center px-2 text-meta font-semibold text-ink-muted">
          {found.searched === 1 ? "Results from 1 open vault" : `Results from ${found.searched} open vaults`}
        </div>
        {found.results.map(({ vault }) => (
          <div key={vault.key} data-cv-vault-hits="" onFocusCapture={(e) => bringToFrontFrom(e.target, vault)}>
            <EntryTree vault={treeVault(vault)} searchQuery={query} showFavoritesOnly={showFavoritesOnly} tagRows />
          </div>
        ))}
        {found.results.length === 0 && <div className="px-2 py-2 text-body text-ink-faint">No match in open vaults.</div>}
        {note && (
          <div data-cv-vault-skipped="" className="flex items-start gap-1.5 px-2 py-2 text-label text-ink-faint">
            <LockIcon size={12} className="mt-0.5 shrink-0" />
            <span>{note}</span>
          </div>
        )}
      </div>
    );
  }

  if (sections.length === 0) {
    return <div className="mt-4 px-4 text-center text-body text-ink-faint">No vault is open.</div>;
  }

  return (
    <div data-cv-vault-sections="">
      {sections.map((vault) => {
        const trust = trustRecordOf(trusted, vault);
        const openId = vault.vaultId !== null && !isUnreportedId(vault.vaultId) ? vault.vaultId : null;
        return (
        <div
          key={vault.key}
          // Working in a vault, with the pointer or the keyboard, brings it to front, so the screens that show one vault follow.
          onPointerDownCapture={(e) => bringToFrontFrom(e.target, vault)}
          onFocusCapture={(e) => bringToFrontFrom(e.target, vault)}
        >
          <VaultSection
            vault={vault}
            collapsed={collapsed.has(vault.key)}
            onToggle={() => toggle(vault.key)}
            onLock={() => void lockSection(vault)}
            onUnlock={() => void unlockSection(vault)}
            autoUnlock={vault.kind === "personal" && vault.state === "open" && autoUnlockOnFor(status, vault.vaultId)}
            trusted={trust !== null}
            teamTrustAllowed={vault.kind === "team" && openId !== null && teamAllowed.includes(openId)}
            onTrust={openId === null ? undefined : () => useTrustStore.getState().ask({ vaultId: openId, name: vault.name, kind: vault.kind })}
            onRemoveTrust={trust === null ? undefined : () => void removeTrustOf(trust.vaultId, vault.name)}
            onSettings={vault.kind === "team" && openId !== null ? () => void openTeamVaultSettings(openId) : undefined}
            sync={vault.kind === "team" && vault.front && teamSyncStatus ? TEAM_SYNC_TEXT[teamSyncStatus] : undefined}
          >
            <EntryTree vault={treeVault(vault)} showFavoritesOnly={showFavoritesOnly} />
          </VaultSection>
        </div>
        );
      })}
    </div>
  );
}
