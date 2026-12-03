// The macOS tray menu: what is happening now (chats that need the user, chats working), how many
// vaults are open, and the ways back into Conduit. Quit says what it will stop.

import type { MenuItemConstructorOptions } from 'electron';
import type { TrayOpen, TrayRow, TrayStatus } from './tray-status.js';

export interface TrayMenuActions {
  open(target: TrayOpen): void;
  showConduit(): void;
  newChat(): void;
  picker(): void;
  setStartAtLogin(on: boolean): void;
  quit(): void;
}

function section(title: string, rows: readonly TrayRow[], actions: TrayMenuActions): MenuItemConstructorOptions[] {
  if (rows.length === 0) return [];
  return [
    { type: 'header', label: title },
    ...rows.map((row): MenuItemConstructorOptions => ({ label: row.label, sublabel: row.detail, click: () => actions.open(row.open) })),
  ];
}

export function trayMenu(status: TrayStatus, startAtLogin: boolean, actions: TrayMenuActions): MenuItemConstructorOptions[] {
  const chats = [...section('Needs you', status.needsYou, actions), ...section('Working now', status.workingNow, actions)];
  return [
    ...(chats.length > 0 ? [...chats, { type: 'separator' } as const] : []),
    { label: status.vaults, enabled: false },
    { type: 'separator' },
    { label: 'Show Conduit', click: () => actions.showConduit() },
    { label: 'New chat', click: () => actions.newChat() },
    { label: 'Credential Picker', accelerator: 'CmdOrCtrl+Shift+Space', click: () => actions.picker() },
    { label: 'Start at login', type: 'checkbox', checked: startAtLogin, click: () => actions.setStartAtLogin(!startAtLogin) },
    { type: 'separator' },
    { label: 'Quit Conduit', ...(status.quit ? { sublabel: status.quit } : {}), click: () => actions.quit() },
  ];
}

/** The count of waiting questions shown beside the tray icon; empty when none wait. */
export function trayTitle(status: TrayStatus): string {
  return status.waiting > 0 ? String(status.waiting) : '';
}
