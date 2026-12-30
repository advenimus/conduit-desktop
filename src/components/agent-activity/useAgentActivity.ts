import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, listenSync } from "../../lib/electron";
import { useVaultStore } from "../../stores/vaultStore";
import type { AgentActivityRequest, AgentActivityResponse, ActivityRecord } from "../../types/agentActivity";

export const ACTIVITY_PAGE = 100;
export const ACTIVITY_CHANGED_EVENT = "agent_activity_changed";

/** The filter as the request sends it; empty fields are left out. */
export type ActivityQuery = Omit<AgentActivityRequest, "offset" | "limit">;

export interface AgentActivityState {
  readonly data: AgentActivityResponse | null;
  readonly items: readonly ActivityRecord[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
  readonly showOlder: () => void;
  /** Reads the newest page again in place of what shows. */
  readonly reload: () => void;
}

/** Which vaults are unlocked now: the log shows a vault's actions only while it is unlocked. */
export function useUnlockedVaults(): string {
  return useVaultStore((s) => s.openVaults.filter((v) => v.unlocked).map((v) => v.id).sort().join("\n"));
}

/** The newest page on top of what was already shown below it, each record once. */
export function mergeNewest(newest: readonly ActivityRecord[], shown: readonly ActivityRecord[]): ActivityRecord[] {
  const ids = new Set(newest.map((r) => r.id));
  const oldest = newest.length > 0 ? newest[newest.length - 1].at : Number.POSITIVE_INFINITY;
  return [...newest, ...shown.filter((r) => !ids.has(r.id) && r.at <= oldest)];
}

/**
 * One filtered view of the log: the newest page, older pages on request, and the newest again when agents
 * act. Main filters the whole log for each read, so while not `active` it waits and reads once on its way back.
 */
export function useAgentActivity(query: ActivityQuery, active: boolean): AgentActivityState {
  const [data, setData] = useState<AgentActivityResponse | null>(null);
  const [items, setItems] = useState<readonly ActivityRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // A read of the newest page gives way to a later one. An older page gives way only to a list read
  // afresh in place of the one it continues, so the newest page merged in meanwhile never drops it.
  const latest = useRef(0);
  const shownList = useRef(0);
  const key = JSON.stringify(query);
  const unlocked = useUnlockedVaults();

  const fetchPage = useCallback(
    async (offset: number, current: () => boolean, place: (page: readonly ActivityRecord[]) => void) => {
      try {
        const response = await invoke<AgentActivityResponse>("agent_activity_list", { ...JSON.parse(key), offset, limit: ACTIVITY_PAGE });
        if (!current()) return;
        setData(response);
        place(response.page.items);
        setError(null);
      } catch (err) {
        if (!current()) return;
        console.error("[agent-activity] could not load", err);
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [key],
  );

  const fetchNewest = useCallback(
    async (place: (page: readonly ActivityRecord[]) => void) => {
      const mine = ++latest.current;
      await fetchPage(0, () => mine === latest.current, place);
      if (mine === latest.current) setLoading(false);
    },
    [fetchPage],
  );

  const reload = useCallback(() => {
    shownList.current += 1;
    setLoading(true);
    void fetchNewest((page) => setItems(page));
  }, [fetchNewest]);

  useEffect(() => {
    setItems([]);
    reload();
  }, [reload, unlocked]);

  const missed = useRef(false);
  const update = useCallback(() => {
    missed.current = !active;
    if (active) void fetchNewest((page) => setItems((shown) => mergeNewest(page, shown)));
  }, [active, fetchNewest]);
  useEffect(() => listenSync(ACTIVITY_CHANGED_EVENT, update), [update]);
  useEffect(() => {
    if (missed.current) update();
  }, [update]);

  const count = useRef(0);
  count.current = items.length;
  const showOlder = useCallback(() => {
    const list = shownList.current;
    void fetchPage(count.current, () => list === shownList.current, (page) => setItems((shown) => [...shown, ...page.filter((r) => !shown.some((s) => s.id === r.id))]));
  }, [fetchPage]);

  return { data, items, loading, error, hasMore: data !== null && items.length < data.page.total, showOlder, reload };
}
