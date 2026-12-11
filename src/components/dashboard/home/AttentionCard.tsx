import { useEffect, useMemo, useRef, useState } from "react";
import { PASSWORD_AGE_LIST_LIMIT, type AttentionAction, type AttentionItem, type HomeSettings, type PasswordAgeItem } from "../../../types/dashboard";
import type { EntryMeta } from "../../../types/entry";
import type { CloudSyncState, LocalBackupState } from "../../../stores/vaultStore";
import type { NamedVault } from "../../vault-panel/named-vaults";
import { useHomeVaults, type HomeVault } from "./homeVaults";
import { dashboardApi } from "../../../lib/dashboardApi";
import { invoke } from "../../../lib/electron";
import { AlertTriangleIcon } from "../../../lib/icons";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import { useAuthStore } from "../../../stores/authStore";
import { useSyncStore } from "../../../stores/syncStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { Button, Card, cx, ListRow, SectionHeader } from "../../ui";
import { buildHomeAttention, formatAge, type VaultAttentionInput } from "./attention";
import { countConnections, EntryIcon } from "./entryDisplay";
import { useDebounced } from "./useDebounced";

const ENTRIES_CHANGE_DEBOUNCE_MS = 1000;

/** What Home reads of one vault beyond its lists: password ages and backup states. */
interface VaultFacts {
  readonly passwordAges: readonly PasswordAgeItem[] | null;
  readonly localBackupState: LocalBackupState | null;
  readonly cloudSyncState: CloudSyncState | null;
}

async function factsOf(vault: NamedVault, withAges: boolean): Promise<VaultFacts> {
  const personal = vault.kind === "personal";
  const [passwordAges, localBackupState, cloudSyncState] = await Promise.all([
    withAges ? dashboardApi.passwordAges(vault.id).catch(() => null) : Promise.resolve(null),
    personal ? invoke<LocalBackupState>("local_backup_get_state", { vaultId: vault.id }).catch(() => null) : Promise.resolve(null),
    personal ? invoke<CloudSyncState>("cloud_sync_get_state", { vaultId: vault.id }).catch(() => null) : Promise.resolve(null),
  ]);
  return { passwordAges, localBackupState, cloudSyncState };
}

/** Each open vault's facts, on mount and 1 s after any vault's entries change. */
function useVaultFacts(homeVaults: readonly HomeVault[], withAges: boolean): ReadonlyMap<string, VaultFacts> {
  const key = homeVaults.map((h) => `${h.vault.id}:${h.entries.length}`).join(",");
  const debouncedKey = useDebounced(key, ENTRIES_CHANGE_DEBOUNCE_MS);
  const [facts, setFacts] = useState<ReadonlyMap<string, VaultFacts>>(new Map());
  const vaultsRef = useRef(homeVaults);
  vaultsRef.current = homeVaults;
  useEffect(() => {
    let alive = true;
    const vaults = vaultsRef.current.map((h) => h.vault);
    Promise.all(vaults.map((v) => factsOf(v, withAges).then((f) => [v.id, f] as const))).then((pairs) => {
      if (alive) setFacts(new Map(pairs));
    });
    return () => {
      alive = false;
    };
  }, [debouncedKey, withAges]);
  return facts;
}

/** The entry's vault comes to front, then its info tab opens. */
async function openHomeEntryInfo(entryId: string, vaultId: string | undefined): Promise<void> {
  if (vaultId !== undefined && useVaultStore.getState().activeVaultId !== vaultId) await useVaultStore.getState().activateVault(vaultId);
  openDashboardForEntry(entryId);
}

function runAction(action: AttentionAction, vaultId: string | undefined): void {
  switch (action) {
    case "review-sync":
      useSyncStore.getState().openView({ kind: "review", row: null });
      return;
    case "open-sync-settings":
      document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "sync", vaultId } }));
      return;
    case "open-backup-settings":
      document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "backup", vaultId } }));
      return;
    case "see-plans":
      invoke("auth_open_pricing").catch((err) => console.warn("[home] auth_open_pricing failed:", err));
      return;
    case "show-passwords":
      return;
  }
}

interface PasswordListProps {
  entryIds: readonly string[];
  entries: readonly EntryMeta[];
  setAt: ReadonlyMap<string, string>;
}

function PasswordList({ entryIds, entries, setAt, vaultId }: PasswordListProps & { vaultId?: string }) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const listed = entryIds.flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
  const now = Date.now();
  const more = listed.length - PASSWORD_AGE_LIST_LIMIT;
  return (
    <div className="mt-2 ml-4 space-y-px">
      {listed.slice(0, PASSWORD_AGE_LIST_LIMIT).map((entry) => (
        <ListRow
          key={entry.id}
          leading={<EntryIcon entry={entry} />}
          meta={setAt.has(entry.id) ? `${formatAge(setAt.get(entry.id)!, now)} old` : undefined}
          onClick={() => void openHomeEntryInfo(entry.id, vaultId)}
        >
          {entry.name}
        </ListRow>
      ))}
      {more > 0 && <p className="px-2 text-meta text-ink-faint">And {more} more</p>}
    </div>
  );
}

function AttentionRow({ item, entries, setAt }: { item: AttentionItem } & Omit<PasswordListProps, "entryIds">) {
  const [showList, setShowList] = useState(false);
  const isPasswords = item.action === "show-passwords";
  const label = isPasswords && showList ? "Hide entries" : item.actionLabel;
  return (
    <div data-attention={item.kind}>
      <div className="flex items-start gap-2">
        <AlertTriangleIcon size={16} className={cx("mt-px shrink-0", item.tone === "danger" ? "text-danger" : "text-warning")} />
        <div className="min-w-0 flex-1">
          <p className="text-label text-ink">
            {item.vault && <span data-attention-vault="" className="font-semibold">{item.vault.name}: </span>}
            {item.title}
          </p>
          {item.detail && <p className="mt-0.5 text-meta text-ink-muted">{item.detail}</p>}
        </div>
        {item.action && (
          <Button size="sm" className="shrink-0" aria-expanded={isPasswords ? showList : undefined} onClick={() => (isPasswords ? setShowList((v) => !v) : runAction(item.action!, item.vault?.id))}>
            {label}
          </Button>
        )}
      </div>
      {isPasswords && showList && item.entryIds && <PasswordList entryIds={item.entryIds} entries={entries} setAt={setAt} vaultId={item.vault?.id} />}
    </div>
  );
}

/** Needs attention (docs/DASHBOARD.md 4.6) over every open vault, each item naming its vault; hidden when nothing needs attention. */
export default function AttentionCard({ settings }: { settings: HomeSettings }) {
  const homeVaults = useHomeVaults();
  const syncState = useSyncStore((s) => s.state);
  const displaced = useSyncStore((s) => s.displaced);
  const sessionConflict = useSyncStore((s) => s.sessionConflict);
  const frontId = useVaultStore((s) => s.activeVaultId);
  const frontCloud = useVaultStore((s) => s.cloudSyncState);
  const frontLocal = useVaultStore((s) => s.localBackupState);
  const teamSyncState = useVaultStore((s) => s.teamSyncState);
  const authMode = useAuthStore((s) => s.authMode);
  const maxConnections = useTierStore((s) => s.maxConnections);
  const isTrialing = useTierStore((s) => s.isTrialing);
  const trialDaysRemaining = useTierStore((s) => s.trialDaysRemaining);
  const facts = useVaultFacts(homeVaults, settings.passwordAgeDays !== null);

  const items = useMemo(() => {
    const vaults: VaultAttentionInput[] = homeVaults.map(({ vault, entries }) => {
      const f = facts.get(vault.id);
      // The vault in front has live backup states (main pushes them); the others are read once.
      const front = vault.id === frontId;
      return {
        vault: { id: vault.id, name: vault.name },
        syncState: syncState?.vault?.lineageId === vault.id ? syncState : null,
        teamSyncState: front && vault.kind === "team" ? teamSyncState : null,
        localBackupState: front ? frontLocal : f?.localBackupState ?? null,
        cloudSyncState: front ? frontCloud : f?.cloudSyncState ?? null,
        passwordAges: f?.passwordAges ?? null,
        entryIds: new Set(entries.map((e) => e.id)),
        connectionCount: countConnections(entries),
      };
    });
    return buildHomeAttention(vaults, { now: Date.now(), displaced, sessionConflict, authMode, settings, maxConnections, isTrialing, trialDaysRemaining });
  }, [homeVaults, facts, frontId, syncState, teamSyncState, frontLocal, frontCloud, displaced, sessionConflict, authMode, settings, maxConnections, isTrialing, trialDaysRemaining]);

  if (items.length === 0) return null;
  return (
    <Card>
      <SectionHeader title="Needs attention" />
      <div className="space-y-3">
        {items.map((item) => {
          const home = homeVaults.find((h) => h.vault.id === item.vault?.id);
          const ages = item.vault ? facts.get(item.vault.id)?.passwordAges ?? [] : [];
          return (
            <AttentionRow
              key={`${item.vault?.id ?? "account"}:${item.kind}`}
              item={item}
              entries={home?.entries ?? []}
              setAt={new Map(ages.map((p) => [p.entryId, p.setAt]))}
            />
          );
        })}
      </div>
    </Card>
  );
}
