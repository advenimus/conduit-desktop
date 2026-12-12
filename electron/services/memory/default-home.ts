/**
 * The memory home until the user picks one (spec M4.2): always a personal vault, kept per computer.
 */

import type { StartupVaults } from '../../ipc/startup-plan.js';

/** A personal vault as the settings name it: its file, and its sync lineage when known. */
export interface HomeVault {
  readonly path: string;
  readonly lineageId: string | null;
}

/**
 * The first personal vault that opens at start; else the personal vault the user opened last (the
 * recent list holds personal vault files only), which is their only one when they have one.
 */
export function defaultMemoryHome(settings: { startup: StartupVaults; recent: readonly string[] }): HomeVault | null {
  const first = (settings.startup ?? []).find((v) => v.kind === 'personal');
  if (first?.kind === 'personal') return { path: first.path, lineageId: first.lineageId };
  const last = settings.recent[0];
  return last === undefined ? null : { path: last, lineageId: null };
}

/** The home the user picked in Settings, Memory, or the default until they pick one. */
export function memoryHomeOf(settings: { chosen: HomeVault | null; startup: StartupVaults; recent: readonly string[] }): HomeVault | null {
  return settings.chosen ?? defaultMemoryHome(settings);
}

/** The picked home as the settings file holds it; anything that does not name a vault file is no pick. */
export function parseMemoryHome(raw: unknown): HomeVault | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { path, lineageId } = raw as { path?: unknown; lineageId?: unknown };
  if (typeof path !== 'string' || path === '') return null;
  return { path, lineageId: typeof lineageId === 'string' && lineageId !== '' ? lineageId : null };
}
