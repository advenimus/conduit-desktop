import { useEffect, useMemo, useState } from "react";
import { dashboardApi } from "../../../lib/dashboardApi";
import { invoke } from "../../../lib/electron";
import { useAuthStore } from "../../../stores/authStore";
import { useSyncStore } from "../../../stores/syncStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore, type CloudSyncState, type LocalBackupState } from "../../../stores/vaultStore";
import type { AttentionItem, HomeSettings, PasswordAgeItem } from "../../../types/dashboard";
import type { EntryMeta } from "../../../types/entry";
import type { NamedVault } from "../../vault-panel/named-vaults";
import { buildHomeAttention, type VaultAttentionInput } from "./attention";
import { countConnections } from "./entryDisplay";
import { useHomeVaults, type HomeVault } from "./homeVaults";
import { useDebounced } from "./useDebounced";

const ENTRIES_CHANGE_DEBOUNCE_MS = 1000;

/** What Home reads of one vault beyond its lists: password ages and backup states. */
interface VaultFacts {
  readonly passwordAges: readonly PasswordAgeItem[] | null;
  readonly localBackupState: LocalBackupState | null;
  readonly cloudSyncState: CloudSyncState | null;
}

/** A fact that cannot be read leaves its line off the page; the reason is logged. */
function orNone<T>(read: Promise<T>, what: string): Promise<T | null> {
  return read.catch((err) => {
    console.warn(`[home] could not read ${what}`, err);
    return null;
  });
}

async function factsOf(vault: NamedVault, withAges: boolean): Promise<VaultFacts> {
  const personal = vault.kind === "personal";
  const [passwordAges, localBackupState, cloudSyncState] = await Promise.all([
    withAges ? orNone(dashboardApi.passwordAges(vault.id), "password ages") : Promise.resolve(null),
    personal ? orNone(invoke<LocalBackupState>("local_backup_get_state", { vaultId: vault.id }), "the local backup state") : Promise.resolve(null),
    personal ? orNone(invoke<CloudSyncState>("cloud_sync_get_state", { vaultId: vault.id }), "the cloud sync state") : Promise.resolve(null),
  ]);
  return { passwordAges, localBackupState, cloudSyncState };
}

/** Each open vault's facts while `shown`: at once, and 1 s after any vault or its entries change (an edited password keeps the count). Null until the first ones are read. */
function useVaultFacts(homeVaults: readonly HomeVault[], withAges: boolean, shown: boolean): ReadonlyMap<string, VaultFacts> | null {
  const debounced = useDebounced(homeVaults, ENTRIES_CHANGE_DEBOUNCE_MS);
  const [facts, setFacts] = useState<ReadonlyMap<string, VaultFacts> | null>(null);
  useEffect(() => {
    if (!shown) return;
    let alive = true;
    const vaults = debounced.map((h) => h.vault);
    Promise.all(vaults.map((v) => factsOf(v, withAges).then((f) => [v.id, f] as const))).then((pairs) => {
      if (alive) setFacts(new Map(pairs));
    });
    return () => {
      alive = false;
    };
  }, [debounced, withAges, shown]);
  return facts;
}

export interface Attention {
  readonly items: readonly AttentionItem[];
  /** False until the vaults' facts were read once, unless nobody asked for them. */
  readonly known: boolean;
  /** Several vaults are open, so an item says which one it is about. */
  readonly namesVaults: boolean;
  entriesOf(vaultId: string | undefined): readonly EntryMeta[];
  /** When each entry's password was set. */
  passwordsSetAt(vaultId: string | undefined): ReadonlyMap<string, string>;
}

/** Everything that needs the person, over every open vault. Reads no vault's facts unless `shown`. */
export function useAttention(settings: HomeSettings, shown = true): Attention {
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
  const facts = useVaultFacts(homeVaults, settings.passwordAgeDays !== null, shown);

  const items = useMemo(() => {
    const vaults: VaultAttentionInput[] = homeVaults.map(({ vault, entries }) => {
      const f = facts?.get(vault.id);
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

  return useMemo(
    () => ({
      items,
      known: !shown || facts !== null,
      namesVaults: homeVaults.length > 1,
      entriesOf: (vaultId) => homeVaults.find((h) => h.vault.id === vaultId)?.entries ?? [],
      passwordsSetAt: (vaultId) => new Map((vaultId ? facts?.get(vaultId)?.passwordAges ?? [] : []).map((p) => [p.entryId, p.setAt])),
    }),
    [items, facts, homeVaults, shown],
  );
}
