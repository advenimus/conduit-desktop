// The tray menu: what is happening now (chats that need the user, chats working), how many vaults are
// open, and the ways back into Conduit. Quit says what it will stop. Section headers and second lines
// exist only on macOS, so elsewhere a header is a plain line and a row's detail joins its label.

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

const header = (title: string, mac: boolean): MenuItemConstructorOptions =>
  mac ? { type: 'header', label: title } : { label: title, enabled: false };

function section(title: string, rows: readonly TrayRow[], actions: TrayMenuActions, mac: boolean): MenuItemConstructorOptions[] {
  if (rows.length === 0) return [];
  return [
    header(title, mac),
    ...rows.map((row): MenuItemConstructorOptions => ({
      ...(mac ? { label: row.label, sublabel: row.detail } : { label: `${row.label}: ${row.detail}` }),
      click: () => actions.open(row.open),
    })),
  ];
}

function quitItems(status: TrayStatus, actions: TrayMenuActions, mac: boolean): MenuItemConstructorOptions[] {
  const quit: MenuItemConstructorOptions = { label: 'Quit Conduit', click: () => actions.quit() };
  if (!status.quit) return [quit];
  return mac ? [{ ...quit, sublabel: status.quit }] : [{ label: status.quit, enabled: false }, quit];
}

export function trayMenu(
  status: TrayStatus,
  startAtLogin: boolean,
  actions: TrayMenuActions,
  platform: NodeJS.Platform = 'darwin',
): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin';
  const chats = [...section('Needs you', status.needsYou, actions, mac), ...section('Working now', status.workingNow, actions, mac)];
  return [
    ...(chats.length > 0 ? [...chats, { type: 'separator' } as const] : []),
    { label: status.vaults, enabled: false },
    { type: 'separator' },
    { label: 'Show Conduit', click: () => actions.showConduit() },
    { label: 'New chat', click: () => actions.newChat() },
    { label: 'Credential picker', accelerator: 'CmdOrCtrl+Shift+Space', click: () => actions.picker() },
    { label: 'Start at login', type: 'checkbox', checked: startAtLogin, click: () => actions.setStartAtLogin(!startAtLogin) },
    { type: 'separator' },
    ...quitItems(status, actions, mac),
  ];
}

/** The count of waiting questions shown beside the tray icon; empty when none wait. */
export function trayTitle(status: TrayStatus): string {
  return status.waiting > 0 ? String(status.waiting) : '';
}
