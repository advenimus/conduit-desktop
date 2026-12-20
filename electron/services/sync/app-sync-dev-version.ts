/**
 * Dev-only app version override: CONDUIT_DEV_APP_VERSION (for example 0.0.1) replaces the version
 * this device reports to the vault-session server (peek, acquire, heartbeat) and writes into its
 * presence, so a test device can fall under a minimum version without changing the minimum for
 * every other app on the stack. Packaged builds ignore it. Launch identity and the update
 * checker keep the real version.
 */

import { SYNC_LOG_PREFIX, type SyncLogger } from './host.js';

export const DEV_APP_VERSION_ENV = 'CONDUIT_DEV_APP_VERSION';

const PLAIN_VERSION = /^\d+\.\d+\.\d+$/;

/** The override, or null (packaged, unset, or not a plain x.y.z version). */
export function devAppVersionOverride(
  isPackaged: boolean,
  env: Readonly<Record<string, string | undefined>>,
  logger: SyncLogger,
): string | null {
  const raw = env[DEV_APP_VERSION_ENV]?.trim();
  if (raw === undefined || raw === '') return null;
  if (isPackaged) {
    logger.warn(`${SYNC_LOG_PREFIX} ${DEV_APP_VERSION_ENV} is ignored in packaged builds`);
    return null;
  }
  if (!PLAIN_VERSION.test(raw)) {
    logger.warn(`${SYNC_LOG_PREFIX} ${DEV_APP_VERSION_ENV} must be a plain x.y.z version`);
    return null;
  }
  logger.warn(`${SYNC_LOG_PREFIX} dev override: the app version reported to the server is forced`, { version: raw });
  return raw;
}
