import { vi } from "vitest";
import { useAuthStore } from "../../../../stores/authStore";
import { useEntryStore } from "../../../../stores/entryStore";
import { useSessionStore, type Session } from "../../../../stores/sessionStore";
import { useSyncStore } from "../../../../stores/syncStore";
import { useTeamStore } from "../../../../stores/teamStore";
import { useTierStore } from "../../../../stores/tierStore";
import { useVaultStore } from "../../../../stores/vaultStore";
import type { EntryMeta, FolderData } from "../../../../types/entry";
import type { OpenVaultView } from "../../../../stores/open-vault-list";
import { resetHomeFeeds } from "../homeFeeds";

/** One open vault for a test: the first is in front and owns the entry store's top-level lists. */
export interface SeededVault {
  id: string;
  name: string;
  kind?: "personal" | "team";
  entries?: EntryMeta[];
  hiddenEntries?: EntryMeta[];
  folders?: FolderData[];
  unlocked?: boolean;
}

export interface HomeStores {
  /** The single open vault "Work" (id L1) holds these. Ignored when `vaults` is given. */
  entries?: EntryMeta[];
  folders?: FolderData[];
  /** Several open vaults; the first is the front vault. */
  vaults?: SeededVault[];
  sessions?: Session[];
  vaultType?: "personal" | "team";
  canCreate?: boolean;
  /** Entry ids the plan locks. */
  locked?: string[];
}

export function openVaultView(v: Pick<SeededVault, "id" | "name" | "kind" | "unlocked">): OpenVaultView {
  return {
    id: v.id,
    kind: v.kind ?? "personal",
    name: null,
    teamId: null,
    path: `/vaults/${v.name}.conduit`,
    displayName: v.name,
    unlocked: v.unlocked ?? true,
    lockedReason: null,
  };
}

/** Seeds every store the Home cards read with quiet defaults; returns the entry store actions as mocks. */
export function seedHomeStores(opts: HomeStores = {}) {
  const actions = {
    openEntry: vi.fn(async () => undefined),
    setSelectedEntry: vi.fn(),
    resolveCredential: vi.fn(async () => null as { password?: string | null } | null),
  };
  const vaults: SeededVault[] = opts.vaults ?? [{ id: "L1", name: "Work", entries: opts.entries, folders: opts.folders }];
  const [front, ...others] = vaults;
  useEntryStore.setState({
    entries: front.entries ?? [],
    hiddenEntries: front.hiddenEntries ?? [],
    folders: front.folders ?? [],
    shownVaultId: front.id,
    byVault: Object.fromEntries(others.map((v) => [v.id, { entries: v.entries ?? [], hiddenEntries: v.hiddenEntries ?? [], folders: v.folders ?? [] }])),
    ...actions,
  } as never);
  useSessionStore.setState({ sessions: opts.sessions ?? [] });
  useVaultStore.setState({
    isUnlocked: true,
    activeVaultId: front.id,
    openVaults: vaults.map((v) => openVaultView(v)),
    vaultType: opts.vaultType ?? "personal",
    credentials: [],
    cloudSyncState: null,
    localBackupState: null,
    teamSyncState: null,
  } as never);
  useTeamStore.setState({ canCreate: () => opts.canCreate ?? true } as never);
  useTierStore.setState({ maxConnections: -1, isTrialing: false, trialDaysRemaining: -1, lockedEntryIds: new Set(opts.locked ?? []) } as never);
  useAuthStore.setState({ authMode: "local", profile: null } as never);
  useSyncStore.setState({ state: null, displaced: null, sessionConflict: null } as never);
  resetHomeFeeds();
  return actions;
}
