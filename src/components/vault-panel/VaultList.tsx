import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import EntryTree, { type TreeVault } from "../entries/EntryTree";
import { AlertCircleIcon, LockIcon } from "../../lib/icons";
import PendingVaultsWarning, { PendingBadge } from "../sync/PendingVaultsWarning";
import { retryStartupTeamVault } from "../../lib/startup-vault";
import { Button } from "../ui";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { useVaultStore } from "../../stores/vaultStore";
import { isUnreportedId } from "../../stores/open-vault-list";
import { autoUnlockOnFor, opensAtStartup, useStartupVaultStore } from "../../stores/startupVaultStore";
import type { EntryMeta } from "../../types/entry";
import type { PanelVault } from "./panel-vaults";
import VaultSection from "./VaultSection";
import { heldId } from "./vault-actions";
import { useVaultMenu } from "./useVaultMenu";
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

function startsUp(status: Parameters<typeof opensAtStartup>[0], vault: PanelVault): boolean {
  if (vault.kind === "personal") return vault.path !== null && opensAtStartup(status, { path: vault.path });
  return vault.teamVaultId !== null && opensAtStartup(status, { teamVaultId: vault.teamVaultId });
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

const openVaultFile = () => document.dispatchEvent(new CustomEvent("conduit:open-vault"));
const newVault = () => document.dispatchEvent(new CustomEvent("conduit:new-vault"));

/** The startup team vault that did not connect: why, and Retry. */
function AutoConnectError() {
  const error = useVaultStore((s) => s.autoConnectError);
  if (!error) return null;
  return (
    <div data-cv-auto-connect-error="" className="flex w-full items-start gap-2 rounded-md border border-danger-border bg-danger-bg px-2 py-1.5 text-left">
      <AlertCircleIcon size={16} className="mt-px shrink-0 text-danger" />
      <p className="min-w-0 flex-1 text-label text-danger">{error}</p>
      <Button size="sm" icon="refresh" onClick={() => void retryStartupTeamVault()}>
        Retry
      </Button>
    </div>
  );
}

/**
 * No vault is open: the panel says so and offers the ways to get one. The vaults it knows follow as
 * locked rows; the vault menu button above holds the rest (every recent file and team vault).
 */
function NothingOpen() {
  return (
    <div data-cv-vault-empty="" data-cv-no-vault="" className="flex flex-col items-center gap-2 border-b border-divider px-4 py-4 text-center">
      <PendingVaultsWarning />
      <div className="text-body font-semibold text-ink-secondary">No vault is open.</div>
      <div className="text-label text-ink-faint">Select a vault to get started</div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" variant="primary" icon="plus" onClick={newVault}>
          New Vault
        </Button>
        <Button size="sm" variant="secondary" icon="folderOpen" onClick={openVaultFile}>
          Open Vault File
        </Button>
      </div>
      <AutoConnectError />
    </div>
  );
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
  const menu = useVaultMenu({
    lock: (vault) => void lockSection(vault),
    unlock: (vault) => void unlockSection(vault),
    members: (vault) => {
      const id = heldId(vault);
      if (id !== null) void openTeamVaultSettings(id);
    },
  });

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

  if (sections.length === 0) return <NothingOpen />;

  return (
    <div data-cv-vault-sections="">
      {sections.every((v) => v.state === "locked") && <NothingOpen />}
      {menu.dialogs}
      {sections.map((vault) => {
        const trust = trustRecordOf(trusted, vault);
        const openId = vault.vaultId !== null && !isUnreportedId(vault.vaultId) ? vault.vaultId : null;
        return (
        <div
          key={vault.key}
          className="border-b border-control last:border-b-0"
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
            startup={startsUp(status, vault)}
            note={vault.state === "locked" && vault.path ? <PendingBadge vaultPath={vault.path} /> : undefined}
            trusted={trust !== null}
            teamTrustAllowed={vault.kind === "team" && openId !== null && teamAllowed.includes(openId)}
            onTrust={openId === null ? undefined : () => useTrustStore.getState().ask({ vaultId: openId, name: vault.name, kind: vault.kind })}
            onRemoveTrust={trust === null ? undefined : () => void removeTrustOf(trust.vaultId, vault.name)}
            onSettings={vault.kind === "team" && openId !== null ? () => void openTeamVaultSettings(openId) : undefined}
            onMenu={(x, y, anchorRight) => menu.open(vault, x, y, anchorRight)}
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
