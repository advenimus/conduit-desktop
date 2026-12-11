import { create } from "zustand";

/** The dialogs the menu opens: its own questions before something stops, and the shortcuts list. */
export type MenuDialog = "sign_out" | "close_my_sessions" | "keyboard_shortcuts";

interface MenuDialogState {
  open: MenuDialog | null;
  show: (dialog: MenuDialog) => void;
  close: () => void;
}

export const useMenuDialogStore = create<MenuDialogState>((set) => ({
  open: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
}));
