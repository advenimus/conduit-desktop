import { create } from "zustand";
import { invoke } from "../lib/electron";
import type { MemorySettingsView } from "../../electron/services/memory/memory-overview-model";

interface MemorySwitchState {
  /** The "Use memory" switch of Settings, Memory; on until the main process says otherwise. */
  on: boolean;
  refresh: () => Promise<void>;
  set: (on: boolean) => void;
}

export const useMemorySwitchStore = create<MemorySwitchState>((set) => ({
  on: true,
  refresh: async () => {
    try {
      const view = await invoke<MemorySettingsView | undefined>("memory_settings_get");
      if (typeof view?.useMemory === "boolean") set({ on: view.useMemory });
    } catch (err) {
      console.warn("[chat] could not read the Use memory switch:", err);
    }
  },
  set: (on) => set({ on }),
}));
