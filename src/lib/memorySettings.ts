import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, listenSync } from "./electron";
import { errorText } from "./errorText";
import { useVaultStore } from "../stores/vaultStore";
import { toast } from "../components/common/Toast";
import { useMemorySwitchStore } from "../stores/memorySwitchStore";
import type { MemoryHomeView, MemoryOverview, MemorySettingsView, OverviewMemory, OverviewVault } from "../../electron/services/memory/memory-overview-model";

export type { MemoryHomeView, MemoryOverview, MemorySettingsView, OverviewMemory, OverviewVault };

const CHAT_EVENT = "chat:event";
const MEMORY_EVENTS: ReadonlySet<string> = new Set(["memory_changed", "memory_undone", "memory_kept"]);

export interface MemorySettings {
  overview: MemoryOverview | null;
  settings: MemorySettingsView | null;
  /** Neither could be read. */
  failed: boolean;
  edit(vaultId: string, memoryId: string, text: string): Promise<boolean>;
  remove(vaultId: string, memoryId: string): Promise<boolean>;
  move(vaultId: string, memoryId: string, targetVaultId: string, targetName: string): Promise<boolean>;
  /** `at`: the change the page showed; Keep refuses one made since. */
  keep(vaultId: string, memoryId: string, at: string): Promise<boolean>;
  undoReview(vaultId: string, memoryId: string): Promise<boolean>;
  setUseMemory(on: boolean): Promise<void>;
  setHome(vaultId: string | null): Promise<void>;
}

/**
 * What Settings, Memory shows, as the main process opens it: the window never receives a sealed
 * value or a key. It reloads when a chat changes a memory, when the open vaults change and when
 * the window comes back into view.
 */
export function useMemorySettings(): MemorySettings {
  const [overview, setOverview] = useState<MemoryOverview | null>(null);
  const [settings, setSettings] = useState<MemorySettingsView | null>(null);
  const [failed, setFailed] = useState(false);
  const vaultsKey = useVaultStore((s) => s.openVaults.map((v) => `${v.id}:${v.unlocked}`).join(","));
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const [nextOverview, nextSettings] = await Promise.all([invoke<MemoryOverview>("memory_overview"), invoke<MemorySettingsView>("memory_settings_get")]);
      if (ticket !== latest.current) return;
      setOverview(nextOverview);
      setSettings(nextSettings);
      setFailed(false);
    } catch (err) {
      console.warn("[settings] could not read memory:", err);
      if (ticket === latest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, vaultsKey]);

  useEffect(() => {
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

  const attempt = useCallback(
    async (what: string, run: () => Promise<unknown>, done?: { title: string; message: string }): Promise<boolean> => {
      try {
        await run();
        if (done) toast.success(done.title, done.message);
        return true;
      } catch (err) {
        toast.error(`Couldn't ${what}`, errorText(err, "Try again."));
        return false;
      } finally {
        await load();
      }
    },
    [load],
  );

  return useMemo(
    () => ({
      overview,
      settings,
      failed,
      edit: (vaultId, memoryId, text) => attempt("save this memory", () => invoke("memory_edit", { vaultId, memoryId, text })),
      remove: (vaultId, memoryId) => attempt("delete this memory", () => invoke("memory_delete", { vaultId, memoryId }), { title: "Memory deleted", message: "No chat will use it." }),
      keep: (vaultId, memoryId, at) => attempt("keep this memory", () => invoke("memory_keep", { vaultId, memoryId, at }), { title: "Memory kept", message: "Chats load it now." }),
      undoReview: (vaultId, memoryId) =>
        attempt("undo this change", () => invoke("memory_review_undo", { vaultId, memoryId }), { title: "Change undone", message: "The last kept text is back." }),
      move: (vaultId, memoryId, targetVaultId, targetName) =>
        attempt("move this memory", () => invoke("memory_move", { vaultId, memoryId, targetVaultId }), { title: "Memory moved", message: `It is now in ${targetName}.` }),
      setUseMemory: async (on) => {
        if (await attempt("change Use memory", () => invoke("memory_use_set", { on }))) useMemorySwitchStore.getState().set(on);
      },
      setHome: async (vaultId) => void (await attempt("change the memory home", () => invoke("memory_home_set", { vaultId }))),
    }),
    [overview, settings, failed, attempt],
  );
}
