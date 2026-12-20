import { useEffect } from "react";
import { create } from "zustand";
import { dashboardApi } from "../../../lib/dashboardApi";
import { useVaultStore } from "../../../stores/vaultStore";
import { isUnreportedId } from "../../../stores/open-vault-list";
import {
  AI_ACTIVITY_POLL_MS,
  HOME_AI_ACTIVITY_LIMIT,
  HOME_RECENT_LIMIT,
  type AiActivityItem,
  type RecentConnection,
} from "../../../types/dashboard";
import { useSessionIdsKey } from "./useDebounced";

const SESSION_CHANGE_DEBOUNCE_MS = 750;

/** A recent connection with the open vault its entry is in. */
export interface VaultRecentConnection extends RecentConnection {
  readonly vaultId: string;
}

interface HomeFeedsState {
  /** null hides the card: no log, a failed load, or nothing loaded yet. */
  readonly aiActivity: readonly AiActivityItem[] | null;
  readonly recent: readonly VaultRecentConnection[] | null;
  /** Bumped by Clear connection history and by every vault unlock or switch. */
  readonly historyVersion: number;
}

// One copy for every Home view on screen (the Home tab and any empty pane), so they share each load.
const useHomeFeeds = create<HomeFeedsState>(() => ({ aiActivity: null, recent: null, historyVersion: 0 }));

// ---------- AI activity: one poller while a Home view is the active tab of its pane ----------

let aiWatchers = 0;
let aiTimer: ReturnType<typeof setInterval> | null = null;
let aiLoading: Promise<void> | null = null;

/** Any unlocked vault: the activity log covers every vault, and the call only needs one to be open. */
function anyUnlockedVault(): string | undefined {
  return useVaultStore.getState().openVaults.find((v) => v.unlocked && !isUnreportedId(v.id))?.id;
}

function loadAiActivity(): Promise<void> {
  aiLoading ??= dashboardApi
    .aiActivity({ limit: HOME_AI_ACTIVITY_LIMIT }, anyUnlockedVault())
    .then(
      (res) => useHomeFeeds.setState({ aiActivity: res.logFound ? res.items : null }),
      (err: unknown) => {
        console.warn("[home] ai_activity_recent failed:", err);
        useHomeFeeds.setState({ aiActivity: null });
      },
    )
    .finally(() => {
      aiLoading = null;
    });
  return aiLoading;
}

const loadIfVisible = () => {
  if (document.visibilityState === "visible") void loadAiActivity();
};

/** Loads now, then every AI_ACTIVITY_POLL_MS while the window is visible, until the last watcher leaves. */
export function watchAiActivity(): () => void {
  aiWatchers += 1;
  if (aiWatchers === 1) {
    void loadAiActivity();
    aiTimer = setInterval(loadIfVisible, AI_ACTIVITY_POLL_MS);
    document.addEventListener("visibilitychange", loadIfVisible);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    aiWatchers -= 1;
    if (aiWatchers > 0) return;
    if (aiTimer !== null) clearInterval(aiTimer);
    aiTimer = null;
    document.removeEventListener("visibilitychange", loadIfVisible);
  };
}

export function useAiActivityFeed(active: boolean): readonly AiActivityItem[] | null {
  useEffect(() => (active ? watchAiActivity() : undefined), [active]);
  return useHomeFeeds((s) => s.aiActivity);
}

// ---------- Recently connected: every unlocked vault's history, newest first ----------

let recentKey: string | null = null;

function unlockedVaultIds(): string[] {
  return useVaultStore.getState().openVaults.filter((v) => v.unlocked && !isUnreportedId(v.id)).map((v) => v.id);
}

/** Every vault's rows, merged by time and cut to the Home limit. */
export function mergeRecent(perVault: readonly (readonly VaultRecentConnection[])[], limit: number): VaultRecentConnection[] {
  return perVault
    .flat()
    .sort((a, b) => (a.lastStartedAt < b.lastStartedAt ? 1 : a.lastStartedAt > b.lastStartedAt ? -1 : 0))
    .slice(0, limit);
}

function requestRecent(key: string): void {
  if (key === recentKey) return;
  recentKey = key;
  const ids = unlockedVaultIds();
  Promise.all(
    ids.map((vaultId) => dashboardApi.historyRecent({ limit: HOME_RECENT_LIMIT }, vaultId).then((rows) => rows.map((r) => ({ ...r, vaultId })))),
  ).then(
    (perVault) => {
      if (recentKey === key) useHomeFeeds.setState({ recent: mergeRecent(perVault, HOME_RECENT_LIMIT) });
    },
    (err: unknown) => {
      console.warn("[home] connection_history_recent failed:", err);
      if (recentKey !== key) return;
      recentKey = null;
      useHomeFeeds.setState({ recent: null });
    },
  );
}

/** Loads when an active Home view sees new session ids (750 ms debounce), another set of open vaults, or a new history version. */
export function useRecentConnectionsFeed(active: boolean): readonly VaultRecentConnection[] | null {
  const sessionsKey = useSessionIdsKey(SESSION_CHANGE_DEBOUNCE_MS);
  const version = useHomeFeeds((s) => s.historyVersion);
  const vaultsKey = useVaultStore((s) => s.openVaults.filter((v) => v.unlocked).map((v) => v.id).join(","));
  useEffect(() => {
    if (active) requestRecent(`${version}\n${vaultsKey}\n${sessionsKey}`);
  }, [active, version, vaultsKey, sessionsKey]);
  return useHomeFeeds((s) => s.recent);
}

export function bumpHistoryVersion(): void {
  useHomeFeeds.setState((s) => ({ historyVersion: s.historyVersion + 1 }));
}

/** Forgets every feed. For tests. */
export function resetHomeFeeds(): void {
  recentKey = null;
  aiLoading = null;
  useHomeFeeds.setState({ aiActivity: null, recent: null, historyVersion: 0 });
}

// A vault opened or locked: its history joins or leaves; with none open the rows go.
useVaultStore.subscribe((state, prev) => {
  if (state.openVaults === prev.openVaults) return;
  if (!state.openVaults.some((v) => v.unlocked)) useHomeFeeds.setState({ recent: null });
});
