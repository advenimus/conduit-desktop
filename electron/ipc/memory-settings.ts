/**
 * The channels behind Settings, Memory (spec M4.7): the overview, the user's own edit, delete and
 * move, the "Use memory" switch and the memory home. The window gets opened text only, never a
 * sealed value or a key.
 */

import { ipcMain } from 'electron';
import type { MemoryVaultRegistry } from '../services/memory/app-memory.js';
import type { HomeVault } from '../services/memory/default-home.js';
import { deleteMemory, editMemory, keepMemory, moveMemory, undoToKept } from '../services/memory/memory-manage.js';
import { chooseMemoryHome, memoryHomeView } from '../services/memory/memory-home-choice.js';
import { memoryOverview, type VaultRoles } from '../services/memory/memory-overview.js';
import type { MemoryHomeView, MemoryOverview, MemorySettingsView } from '../services/memory/memory-overview-model.js';
import type { MemoryPorts } from '../services/memory/memory-store.js';
import { fieldsOf, textArg } from './memory-args.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface MemorySettingsDeps {
  /** Every open vault: Settings is not limited to any chat's reach. */
  ports(): MemoryPorts;
  openVaults: MemoryVaultRegistry;
  /** The user's roles in the open team vaults, read from the server; a vault it cannot answer for is read only. */
  roles(): Promise<VaultRoles>;
  useMemory: { get(): boolean; set(on: boolean): void };
  /** The home the user picked; null while the default is used. */
  chosenHome: { get(): HomeVault | null; set(home: HomeVault | null): void };
}

const target = (raw: unknown) => ({ vaultId: textArg(raw, 'vaultId'), memoryId: textArg(raw, 'memoryId') });

/** The change time the page showed, when it sent one: Keep then refuses a change made since. */
function shownAt(raw: unknown): { at?: string } {
  const at = fieldsOf(raw).at;
  if (at === undefined) return {};
  if (typeof at !== 'string' || at === '') throw new Error('at must be the time of the change the page showed.');
  return { at };
}

function settingsView(deps: MemorySettingsDeps): MemorySettingsView {
  return { useMemory: deps.useMemory.get(), home: memoryHomeView(deps.ports(), deps.chosenHome.get() !== null) };
}

export function registerMemorySettingsHandlers(deps: () => MemorySettingsDeps, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('memory_overview', async (): Promise<MemoryOverview> => {
    const d = deps();
    return memoryOverview(d.ports(), await d.roles());
  });
  ipc.handle('memory_edit', async (_e, raw) => {
    const d = deps();
    editMemory(d.ports(), await d.roles(), { ...target(raw), text: textArg(raw, 'text') });
  });
  ipc.handle('memory_delete', async (_e, raw) => {
    const d = deps();
    deleteMemory(d.ports(), await d.roles(), target(raw));
  });
  ipc.handle('memory_keep', async (_e, raw) => {
    const d = deps();
    keepMemory(d.ports(), await d.roles(), { ...target(raw), ...shownAt(raw) });
  });
  ipc.handle('memory_review_undo', async (_e, raw) => {
    const d = deps();
    undoToKept(d.ports(), await d.roles(), target(raw));
  });
  ipc.handle('memory_move', async (_e, raw) => {
    const d = deps();
    return moveMemory(d.ports(), await d.roles(), { ...target(raw), targetVaultId: textArg(raw, 'targetVaultId') });
  });
  ipc.handle('memory_settings_get', async (): Promise<MemorySettingsView> => settingsView(deps()));
  ipc.handle('memory_use_set', async (_e, raw): Promise<boolean> => {
    const on = fieldsOf(raw).on;
    if (typeof on !== 'boolean') throw new Error('on must be true or false.');
    deps().useMemory.set(on);
    return on;
  });
  ipc.handle('memory_home_set', async (_e, raw): Promise<MemoryHomeView> => {
    const d = deps();
    const vaultId = fieldsOf(raw).vaultId;
    if (vaultId !== null && typeof vaultId !== 'string') throw new Error('vaultId must be a vault id or null.');
    d.chosenHome.set(chooseMemoryHome(d.openVaults, vaultId));
    return settingsView(d).home;
  });
}
