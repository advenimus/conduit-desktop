/** The memory home as this computer's settings give it (spec M4.2). */

import { readSettings } from '../../ipc/settings.js';
import { parseStartupVaults } from '../../ipc/startup-plan.js';
import { defaultMemoryHome, type HomeVault } from './default-home.js';

export function settingsMemoryHome(): HomeVault | null {
  const settings = readSettings();
  return defaultMemoryHome({ startup: parseStartupVaults(settings.startup_vault), recent: settings.recent_vaults ?? [] });
}
