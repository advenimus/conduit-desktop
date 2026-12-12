import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, listenSync } from "./electron";
import { useVaultStore } from "../stores/vaultStore";
import { isUnreportedId } from "../stores/open-vault-list";
import { toast } from "../components/common/Toast";
import type { HomeMemory } from "../../electron/services/memory/memory-model";

export type { HomeMemory };

const HOME_MEMORY_LIMIT = 5;
const CHAT_EVENT = "chat:event";
const MEMORY_EVENTS: ReadonlySet<string> = new Set(["memory_changed", "memory_undone", "memory_kept"]);

/**
 * The newest memories agents saved in the open vaults, as the main process opens them (Home "Agent
 * learnings" card). The window never receives a sealed value; it reloads when a chat changes a
 * memory, when the open vaults change and when the window comes back into view.
 */
export function useHomeMemories(): { memories: readonly HomeMemory[]; undo(memory: HomeMemory): Promise<void> } {
  const [memories, setMemories] = useState<readonly HomeMemory[]>([]);
  const unlockedKey = useVaultStore((s) => s.openVaults.filter((v) => v.unlocked && !isUnreportedId(v.id)).map((v) => v.id).join(","));
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    const next = unlockedKey === "" ? [] : await invoke<HomeMemory[]>("memory_home_list", { limit: HOME_MEMORY_LIMIT }).catch((err: unknown) => {
      console.warn("[home] memory_home_list failed:", err);
      return null;
    });
    if (next !== null && ticket === latest.current) setMemories(next);
  }, [unlockedKey]);

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    const unlisten = listenSync<{ event?: { type?: string } }>(CHAT_EVENT, (e) => {
      if (MEMORY_EVENTS.has(e.payload.event?.type ?? "")) void load();
    });
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      unlisten();
    };
  }, [load]);

  const undo = useCallback(
    async (memory: HomeMemory) => {
      try {
        await invoke("memory_home_undo", { vaultId: memory.vault.id, memoryId: memory.id, at: memory.at });
      } catch (err) {
        toast.error("Could not undo", err instanceof Error ? err.message : String(err));
      }
      await load();
    },
    [load],
  );

  return useMemo(() => ({ memories, undo }), [memories, undo]);
}
