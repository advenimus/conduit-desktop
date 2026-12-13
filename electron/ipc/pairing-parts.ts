/** What pairing a phone and serving it later share: where the link keys are kept, the relay, and this computer's name. */

import { app, safeStorage } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { getDataDir, getEnvConfig } from '../services/env-config.js';
import { AppState } from '../services/state.js';
import { createLinkStore, type LinkStore } from '../services/pairing/link-store.js';
import type { RpcResult } from '../services/pairing/pairing-service.js';
import { relayBase } from '../services/pairing/relay-address.js';
import { relayTokens } from '../services/relay/relay-token.js';

export const DEV_RELAY_URL_ENV = 'CONDUIT_DEV_RELAY_URL';

let links: LinkStore | null = null;

export function pairingDir(): string {
  return path.join(getDataDir(), 'pairing');
}

export function computerName(): string {
  return os.hostname().replace(/\.local$/i, '') || 'This computer';
}

/** The keys of the phones paired to this computer, per account. */
export function pairingLinks(): LinkStore {
  links ??= createLinkStore({ store: safeStorage, platform: process.platform, dir: pairingDir() });
  return links;
}

/** Where this computer joins the relay. */
export function pairingRelayBase(): string {
  const config = getEnvConfig();
  return relayBase({
    appwriteEndpoint: config.appwriteEndpoint,
    preview: config.environment === 'preview',
    packaged: app.isPackaged,
    override: process.env[DEV_RELAY_URL_ENV],
  });
}

/** A backend call as the signed-in account, its error reduced to code and message. */
export async function accountRpc(fn: string, args: Record<string, unknown>): Promise<RpcResult> {
  const { data, error } = await AppState.getInstance().authService.getDb().rpc(fn, args);
  return { data, error: error ? { code: error.code, message: error.message } : null };
}

/** A relay token for one of the signed-in account's links, or null. */
export const relayToken = relayTokens({
  signedIn: () => AppState.getInstance().authService.getAuthState().user !== null,
  rpc: accountRpc,
});
