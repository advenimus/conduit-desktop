/**
 * "Pair a remote" in Settings: the window starts, confirms or stops one pairing and is told each
 * step. Keys, secrets and the QR code's text stay in this process; the window gets the picture.
 */

import { app, ipcMain, safeStorage } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { getDataDir, getEnvConfig } from '../services/env-config.js';
import { hostIdIn } from '../services/pairing/host-id.js';
import { createLinkStore } from '../services/pairing/link-store.js';
import { createPairingService, type PairingService, type RpcResult } from '../services/pairing/pairing-service.js';
import { qrSvg } from '../services/pairing/qr-picture.js';
import { relayBase, relayLinkUrl } from '../services/pairing/relay-address.js';
import { RelayLink } from '../services/relay/relay-link.js';
import { openRelaySocket } from '../services/relay/relay-socket.js';
import { AppState } from '../services/state.js';

export const PAIRING_CHANGED_EVENT = 'pairing:changed';
export const DEV_RELAY_URL_ENV = 'CONDUIT_DEV_RELAY_URL';

let service: PairingService | null = null;

function pairingDir(): string {
  return path.join(getDataDir(), 'pairing');
}

function computerName(): string {
  return os.hostname().replace(/\.local$/i, '') || 'This computer';
}

function createService(state: AppState): PairingService {
  const auth = state.authService;
  const config = getEnvConfig();
  const base = relayBase({
    appwriteEndpoint: config.appwriteEndpoint,
    preview: config.environment === 'preview',
    packaged: app.isPackaged,
    override: process.env[DEV_RELAY_URL_ENV],
  });
  return createPairingService({
    account: () => auth.getAuthState().user?.id ?? null,
    rpc: async (fn, args): Promise<RpcResult> => {
      const { data, error } = await auth.getDb().rpc(fn, args);
      return { data, error: error ? { code: error.code, message: error.message } : null };
    },
    hostId: async () => hostIdIn(pairingDir()),
    hostName: computerName,
    links: createLinkStore({ store: safeStorage, platform: process.platform, dir: pairingDir() }),
    openLink: ({ hostId, linkId, onFrame, onState }) =>
      new RelayLink({
        url: relayLinkUrl(base, { host: hostId, link: linkId, role: 'host' }),
        getJwt: ({ fresh }) => auth.getAccessToken({ fresh }),
        openSocket: openRelaySocket,
        onFrame,
        onState,
      }),
    renderQr: qrSvg,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    emit: (view) => state.getMainWindow()?.webContents.send(PAIRING_CHANGED_EVENT, view),
  });
}

export function registerPairingHandlers(): void {
  const state = AppState.getInstance();
  service = createService(state);
  const pairing = service;
  state.authService.onStateChange((auth) => {
    if (!auth.user) void pairing.cancel();
  });
  ipcMain.handle('pairing_start', () => pairing.start());
  ipcMain.handle('pairing_view', () => pairing.view());
  ipcMain.handle('pairing_confirm', async (_e, args: unknown) => {
    const match = (args as { match?: unknown } | null)?.match;
    if (typeof match !== 'boolean') throw new Error('pairing_confirm needs match: true or false');
    await pairing.confirm(match);
    return pairing.view();
  });
  ipcMain.handle('pairing_cancel', async () => {
    await pairing.cancel();
    return pairing.view();
  });
}
