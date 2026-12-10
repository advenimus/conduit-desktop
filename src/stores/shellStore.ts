import { create } from "zustand";

export const CHATS_PANE_WIDTH = 272;
export const VAULT_PANEL_MIN_WIDTH = 240;
export const VAULT_PANEL_MAX_WIDTH = 560;
const VAULT_PANEL_DEFAULT_WIDTH = 288;
export const MIN_CONTENT_WIDTH = 480;

export const TOGGLE_VAULT_PANEL_EVENT = "conduit:toggle-vault-panel";

const STORAGE_KEY_WIDTH = "conduit:vault-panel-width";
const STORAGE_KEY_CHATS_OPEN = "conduit:chats-pane-open";
const STORAGE_KEY_VAULTS_OPEN = "conduit:vault-panel-open";
const STORAGE_KEY_RAIL_VIEW = "conduit:rail-view";

export type RailView = "chats" | "vaults";

interface ShellLayout {
  chatsOpen: boolean;
  vaultsOpen: boolean;
  railView: RailView;
  vaultWidth: number;
  viewportWidth: number;
  rightPanelWidth: number;
}

interface ShellState extends ShellLayout {
  menuOpen: boolean;
  toggleChats: () => void;
  toggleVaults: () => void;
  showVaults: () => void;
  showChats: () => void;
  hideRail: () => void;
  setRailView: (view: RailView) => void;
  setVaultWidth: (width: number) => void;
  saveVaultWidth: () => void;
  setViewportWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  setMenuOpen: (open: boolean) => void;
}

/** Chats and vaults share one switchable rail once both beside the sessions would leave them under 480px. */
export function selectFolded(s: ShellLayout): boolean {
  if (!s.chatsOpen || !s.vaultsOpen) return false;
  return s.viewportWidth < CHATS_PANE_WIDTH + s.vaultWidth + s.rightPanelWidth + MIN_CONTENT_WIDTH;
}

export function selectLeftPane(s: ShellLayout): "chats" | "rail" | null {
  if (selectFolded(s)) return "rail";
  return s.chatsOpen ? "chats" : null;
}

export function selectVaultsVisible(s: ShellLayout): boolean {
  return selectFolded(s) ? s.railView === "vaults" : s.vaultsOpen;
}

/** Widths the side panes take from the window, left and right of the sessions. */
export function selectSideWidths(s: ShellLayout): { left: number; right: number } {
  if (selectFolded(s)) return { left: s.vaultWidth, right: 0 };
  return { left: s.chatsOpen ? CHATS_PANE_WIDTH : 0, right: s.vaultsOpen ? s.vaultWidth : 0 };
}

function spareWidth(s: ShellLayout): number {
  const { left, right } = selectSideWidths(s);
  return s.viewportWidth - left - right - s.rightPanelWidth - MIN_CONTENT_WIDTH;
}

export function maxRightPanelWidth(s: ShellLayout, cap: number): number {
  return Math.min(cap, s.rightPanelWidth + spareWidth(s));
}

function clampWidth(width: number, max = VAULT_PANEL_MAX_WIDTH): number {
  return Math.min(Math.max(width, VAULT_PANEL_MIN_WIDTH), Math.max(max, VAULT_PANEL_MIN_WIDTH));
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the layout just won't survive a restart.
  }
}

function loadWidth(): number {
  const val = parseInt(readStorage(STORAGE_KEY_WIDTH) ?? "", 10);
  return Number.isFinite(val) ? clampWidth(val) : VAULT_PANEL_DEFAULT_WIDTH;
}

function initialLayout(): ShellLayout {
  return {
    chatsOpen: readStorage(STORAGE_KEY_CHATS_OPEN) !== "false",
    vaultsOpen: readStorage(STORAGE_KEY_VAULTS_OPEN) !== "false",
    railView: readStorage(STORAGE_KEY_RAIL_VIEW) === "vaults" ? "vaults" : "chats",
    vaultWidth: loadWidth(),
    viewportWidth: window.innerWidth,
    rightPanelWidth: 0,
  };
}

export const useShellStore = create<ShellState>((set, get) => {
  // In the rail a toggle first brings its view forward; a second one hides that pane.
  const togglePane = (view: RailView) => {
    const s = get();
    const key = view === "chats" ? "chatsOpen" : "vaultsOpen";
    if (selectFolded(s) && s.railView !== view) set({ railView: view });
    else set({ [key]: !s[key], railView: view } as Partial<ShellLayout>);
  };

  return {
    ...initialLayout(),
    menuOpen: false,

    toggleChats: () => togglePane("chats"),
    toggleVaults: () => togglePane("vaults"),
    showVaults: () => set({ vaultsOpen: true, railView: "vaults" }),
    showChats: () => set({ chatsOpen: true, railView: "chats" }),
    hideRail: () => set({ chatsOpen: false, vaultsOpen: false }),
    setRailView: (railView) => set({ railView }),

    setVaultWidth: (width) => {
      const s = get();
      const besideChats = !selectFolded(s) && s.chatsOpen ? CHATS_PANE_WIDTH : 0;
      const room = s.viewportWidth - besideChats - s.rightPanelWidth - MIN_CONTENT_WIDTH;
      const vaultWidth = clampWidth(width, Math.min(VAULT_PANEL_MAX_WIDTH, room));
      if (vaultWidth !== s.vaultWidth) set({ vaultWidth });
    },

    saveVaultWidth: () => writeStorage(STORAGE_KEY_WIDTH, String(get().vaultWidth)),

    setViewportWidth: (viewportWidth) => {
      if (get().viewportWidth !== viewportWidth) set({ viewportWidth });
    },

    setRightPanelWidth: (rightPanelWidth) => {
      const before = get();
      if (before.rightPanelWidth === rightPanelWidth) return;
      // The AI panel is what takes the room, so the vault tree in use stays in front on the rail.
      const foldedByPanel = !selectFolded(before) && selectFolded({ ...before, rightPanelWidth });
      set({ rightPanelWidth, ...(foldedByPanel ? { railView: "vaults" as const } : {}) });
    },

    setMenuOpen: (menuOpen) => set({ menuOpen }),
  };
});

useShellStore.subscribe((s, prev) => {
  if (s.chatsOpen !== prev.chatsOpen) writeStorage(STORAGE_KEY_CHATS_OPEN, String(s.chatsOpen));
  if (s.vaultsOpen !== prev.vaultsOpen) writeStorage(STORAGE_KEY_VAULTS_OPEN, String(s.vaultsOpen));
  if (s.railView !== prev.railView) writeStorage(STORAGE_KEY_RAIL_VIEW, s.railView);
});

window.addEventListener("resize", () => {
  useShellStore.getState().setViewportWidth(window.innerWidth);
});

document.addEventListener(TOGGLE_VAULT_PANEL_EVENT, () => {
  useShellStore.getState().toggleVaults();
});
