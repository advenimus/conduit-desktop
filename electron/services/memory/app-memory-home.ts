/** The memory home and the "Use memory" switch as this computer's settings give them (spec M4.2, M4.7). */

import { readSettings } from '../../ipc/settings.js';
import { parseStartupVaults } from '../../ipc/startup-plan.js';
import { memoryHomeOf, type HomeVault } from './default-home.js';

export function settingsMemoryHome(): HomeVault | null {
  const settings = readSettings();
  return memoryHomeOf({ chosen: settings.memory_home, startup: parseStartupVaults(settings.startup_vault), recent: settings.recent_vaults ?? [] });
}

/** Whether chats on this computer use memory. */
export const settingsUseMemory = (): boolean => readSettings().use_memory !== false;
