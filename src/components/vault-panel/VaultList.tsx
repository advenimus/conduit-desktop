import { useEffect, useMemo, useRef, type HTMLAttributes, type RefObject, type SyntheticEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import EntryTree, { type TreeVault } from "../entries/EntryTree";
import { LockIcon } from "@conduit/design-system/icons";
import PendingVaultsWarning, { PendingBadge } from "../sync/PendingVaultsWarning";
import { retryStartupTeamVault } from "../../lib/startup-vault";
import { Button, Callout, EmptyState, Tray, TraySheet } from "@conduit/design-system";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { ownsTopLevel, type VaultEntriesShape } from "../../stores/vault-entries";
import { useVaultStore } from "../../stores/vaultStore";
import { isUnreportedId } from "../../stores/open-vault-list";
import { autoUnlockOnFor, opensAtStartup, useStartupVaultStore } from "../../stores/startupVaultStore";
import type { EntryMeta } from "../../types/entry";
import type { PanelVault } from "./panel-vaults";
import TeamVaultsFailed from "../vault/TeamVaultsFailed";
import VaultCount from "./VaultCount";
import VaultSection from "./VaultSection";
import { heldId } from "./vault-actions";
import { useVaultMenu } from "./useVaultMenu";
import { bringToFront, expandKeyOf, lockSection, openTeamVaultSettings, unlockSection, useFrontComesBack, useVaultSections } from "./useVaultSections";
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

/**
 * Working in a vault's rows, with the pointer or the keyboard, brings it to front, so the screens that show one vault
 * follow. The focus alone does not: a dialog that closes gives it back to the row it came from, also when the person
 * just picked another vault in that dialog. Shortcuts act on the vault already in front.
 */
function workingIn(vault: PanelVault): HTMLAttributes<HTMLDivElement> {
  const front = (e: SyntheticEvent) => bringToFrontFrom(e.target, vault);
  return {
    onPointerDownCapture: front,
    // A screen reader presses a row without a pointer.
    onClickCapture: front,
    onKeyDownCapture: (e) => {
      if (e.key !== "Tab" && !e.metaKey && !e.ctrlKey) front(e);
    },
    onKeyUpCapture: (e) => {
      if (e.key === "Tab") front(e);
    },
  };
}

/** How many entries a vault holds (null: the vault in front), or null while they are still being read. */
function entryCountOf(lists: VaultEntriesShape, vaultId: string | null, frontId: string | null): number | null {
  const count = vaultEntriesOf(lists, vaultId, frontId).entries.length;
  if (count > 0) return count;
  const read = lists.shownVaultId !== null && (ownsTopLevel(lists, vaultId, frontId) || (vaultId !== null && vaultId in lists.byVault));
  return read ? 0 : null;
}

interface Entries {
  readonly entriesOf: (vaultId: string) => readonly EntryMeta[];
  readonly countOf: (vaultId: string | null) => number | null;
}

/** Every open vault's entries, for the search and the counts; the front vault's come from the lists today's screens read. */
function useEntries(): Entries {
  const frontId = useVaultStore((s) => s.activeVaultId);
  const lists = useEntryStore(useShallow((s) => ({ entries: s.entries, hiddenEntries: s.hiddenEntries, folders: s.folders, byVault: s.byVault, shownVaultId: s.shownVaultId })));
  return useMemo(
    () => ({
      entriesOf: (vaultId) => vaultEntriesOf(lists, vaultId, frontId).entries,
      countOf: (vaultId) => entryCountOf(lists, vaultId, frontId),
    }),
    [lists, frontId],
  );
}

const openVaultFile = () => document.dispatchEvent(new CustomEvent("conduit:open-vault"));
const newVault = () => document.dispatchEvent(new CustomEvent("conduit:new-vault"));

/** The startup team vault that did not connect: why, and Retry. Without one, whether the team vaults could be read. */
function AutoConnectError() {
  const error = useVaultStore((s) => s.autoConnectError);
  if (!error) return <TeamVaultsFailed className="mb-2" />;
  return (
    <Callout
      data-cv-auto-connect-error=""
      tone="danger"
      size="sm"
      className="mb-2"
      actions={
        <Button size="sm" onClick={() => void retryStartupTeamVault()}>
          Retry
        </Button>
      }
    >
      {error}
    </Callout>
  );
}

/**
 * No vault is open: the panel says so and offers the ways to get one. The vaults it knows follow as
 * closed trays; the vault menu button above holds the rest (every recent file and team vault).
 */
function NothingOpen() {
  return (
    <div data-cv-vault-empty="" data-cv-no-vault="" className="flex flex-col gap-2 pb-2">
      <PendingVaultsWarning />
      <EmptyState compact flush title="Open or create a vault to get started" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={newVault}>
          New vault
        </Button>
        <Button size="sm" onClick={openVaultFile}>
          Open vault file
        </Button>
      </div>
    </div>
  );
}

const isSameVault = (a: PanelVault, b: PanelVault) => a.kind === b.kind && a.path === b.path && a.teamVaultId === b.teamVaultId;

/** A vault that locks draws its section anew. When Lock had the focus, Unlock in its place takes it. */
function useLockKeepsFocus(sections: readonly PanelVault[], root: RefObject<HTMLElement | null>): (vault: PanelVault) => void {
  const locking = useRef<PanelVault | null>(null);
  useEffect(() => {
    const vault = locking.current;
    const index = vault ? sections.findIndex((s) => s.state === "locked" && isSameVault(s, vault)) : -1;
    if (index < 0) return;
    locking.current = null;
    if (document.activeElement !== document.body) return;
    root.current?.querySelectorAll("[data-cv-vault-section]")[index]?.querySelector<HTMLElement>("[data-cv-vault-unlock]")?.focus();
  }, [sections, root]);
  return (vault) => {
    locking.current = vault;
    // A lock the person called off must not take the focus when the vault locks some other time.
    void lockSection(vault).finally(() => {
      locking.current = null;
    });
  };
}

interface VaultListProps {
  searchQuery: string;
  showFavoritesOnly: boolean;
}

export default function VaultList(props: VaultListProps) {
  return (
    <>
      <AutoConnectError />
      <VaultListBody {...props} />
    </>
  );
}

/** The panel's body: one section per vault, or while searching, the hits of every open vault. */
function VaultListBody({ searchQuery, showFavoritesOnly }: VaultListProps) {
  const { sections, collapsed, toggle } = useVaultSections();
  useFrontComesBack();
  const { entriesOf, countOf } = useEntries();
  // The open personal vaults that unlock by themselves at start, each by its id.
  const status = useStartupVaultStore((s) => s.status);
  const trusted = useTrustStore((s) => s.trusted);
  const teamAllowed = useTrustStore((s) => s.teamAllowed);
  const teamSyncStatus = useVaultStore((s) => s.teamSyncState?.status);
  const query = searchQuery.trim();
  const sectionsRef = useRef<HTMLDivElement>(null);
  const lock = useLockKeepsFocus(sections, sectionsRef);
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
      <div data-cv-vault-search-results="">
        <Tray>
          <div className="flex h-9 items-center px-3 font-medium text-ink-secondary">
            <span className="truncate">{found.searched === 1 ? "Results from 1 open vault" : `Results from ${found.searched} open vaults`}</span>
          </div>
          <TraySheet>
            {found.results.map(({ vault }) => (
              <div key={vault.key} data-cv-vault-hits="" className="mt-2 first:mt-0" {...workingIn(vault)}>
                <EntryTree vault={treeVault(vault)} searchQuery={query} showFavoritesOnly={showFavoritesOnly} tagRows={found.searched > 1} />
              </div>
            ))}
            {found.results.length === 0 && <EmptyState compact title="No matches in open vaults" />}
          </TraySheet>
        </Tray>
        {note && (
          <div data-cv-vault-skipped="" className="flex items-start gap-2 px-3 py-2 text-meta text-ink-muted">
            <LockIcon size={16} className="shrink-0" />
            <span>{note}</span>
          </div>
        )}
      </div>
    );
  }

  if (sections.length === 0) return <NothingOpen />;

  const nothingOpen = sections.every((v) => v.state === "locked");
  return (
    <div ref={sectionsRef} data-cv-vault-sections="" className="flex flex-col gap-2">
      {nothingOpen && <NothingOpen />}
      {menu.dialogs}
      {sections.map((vault) => {
        const trust = trustRecordOf(trusted, vault);
        const tree = treeVault(vault);
        const openId = vault.vaultId !== null && !isUnreportedId(vault.vaultId) ? vault.vaultId : null;
        return (
        <div key={vault.key} {...workingIn(vault)}>
          <VaultSection
            vault={vault}
            collapsed={collapsed.has(vault.key)}
            onToggle={() => toggle(vault.key)}
            onLock={() => lock(vault)}
            onUnlock={() => void unlockSection(vault)}
            autoUnlock={vault.kind === "personal" && vault.state === "open" && autoUnlockOnFor(status, vault.vaultId)}
            startup={startsUp(status, vault)}
            count={vault.state === "open" ? <VaultCount vaultId={tree?.id ?? null} entries={countOf(tree?.id ?? null)} /> : undefined}
            note={vault.state === "locked" && vault.path ? <PendingBadge vaultPath={vault.path} /> : undefined}
            trusted={trust !== null}
            teamTrustAllowed={vault.kind === "team" && openId !== null && teamAllowed.includes(openId)}
            onTrust={openId === null ? undefined : () => useTrustStore.getState().ask({ vaultId: openId, name: vault.name, kind: vault.kind })}
            onRemoveTrust={trust === null ? undefined : () => void removeTrustOf(trust.vaultId, vault.name)}
            onSettings={vault.kind === "team" && openId !== null ? () => void openTeamVaultSettings(openId) : undefined}
            onMenu={(x, y, anchorRight) => menu.open(vault, x, y, anchorRight)}
            sync={vault.kind === "team" && vault.front && teamSyncStatus ? TEAM_SYNC_TEXT[teamSyncStatus] : undefined}
          >
            <EntryTree vault={tree} showFavoritesOnly={showFavoritesOnly} />
          </VaultSection>
        </div>
        );
      })}
    </div>
  );
}
