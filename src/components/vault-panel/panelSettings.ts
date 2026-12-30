import { create } from "zustand";
import { invoke } from "../../lib/electron";

const PANEL_SETTINGS_KEY = "vault-panel";
const ADDRESS_ON_RIGHT_DEFAULT = true;

interface PanelSettingsState {
  /** Null until the saved choice is read. */
  readonly addressOnRight: boolean | null;
}

const usePanelSettingsStore = create<PanelSettingsState>(() => ({ addressOnRight: null }));
let loading: Promise<void> | null = null;

function parseAddressOnRight(raw: unknown): boolean {
  const saved = typeof raw === "object" && raw !== null ? (raw as { addressOnRight?: unknown }).addressOnRight : undefined;
  return typeof saved === "boolean" ? saved : ADDRESS_ON_RIGHT_DEFAULT;
}

/** Reads the saved choice once; App calls it at start. */
export function preloadPanelSettings(): void {
  loading ??= invoke<unknown>("ui_state_get", { key: PANEL_SETTINGS_KEY }).then(
    (raw) => {
      // A choice made while this was read is newer.
      if (usePanelSettingsStore.getState().addressOnRight === null) usePanelSettingsStore.setState({ addressOnRight: parseAddressOnRight(raw) });
    },
    (err: unknown) => {
      console.warn("[vault panel] Could not read whether addresses show, so they stay hidden until they are turned on:", err);
      // Saved as hidden, or the next start would read a new file and show them to a person who had turned them off.
      if (usePanelSettingsStore.getState().addressOnRight === null) setAddressOnRight(false);
    },
  );
}

/**
 * Whether addresses show beside entries. People turn it off to share their screen, so it is false until
 * the saved choice is known.
 */
export function useAddressOnRight(): boolean {
  return usePanelSettingsStore((s) => s.addressOnRight ?? false);
}

/** Shows or hides the addresses at once, and keeps the choice for the next start. */
export function setAddressOnRight(addressOnRight: boolean): void {
  usePanelSettingsStore.setState({ addressOnRight });
  invoke("ui_state_set", { key: PANEL_SETTINGS_KEY, value: { version: 1, addressOnRight } }).catch((err: unknown) =>
    console.warn("[vault panel] ui_state_set failed:", err),
  );
}

/** Forgets the loaded choice, as a new start does. For tests. */
export function resetPanelSettings(): void {
  loading = null;
  usePanelSettingsStore.setState({ addressOnRight: null });
}
