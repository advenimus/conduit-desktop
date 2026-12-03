/**
 * Settings, Remotes: the account's paired phones with when each was last used, and removing one from
 * here for any host of the account. Removal is checked and recorded by the server; the relay is asked
 * to cut the link at once with this device's own session.
 */

import { ipcMain } from 'electron';
import { hostIdIn } from '../services/pairing/host-id.js';
import { relayRevokeUrl } from '../services/pairing/relay-address.js';
import { createRemotes } from '../services/remote/remotes.js';
import { AppState } from '../services/state.js';
import { computerName, pairingDir, pairingRelayBase } from './pairing-parts.js';
import { remotesChanged, syncRemoteLinks } from './remote-links.js';

const REVOKE_TIMEOUT_MS = 5_000;
const COLUMNS = 'id,host_id,host_name,remote_name,status,created_at,last_used_at';

export function registerRemotesHandlers(): void {
  const auth = AppState.getInstance().authService;
  const base = pairingRelayBase();
  const remotes = createRemotes({
    account: () => auth.getAuthState().user?.id ?? null,
    hostId: async () => hostIdIn(pairingDir()),
    deviceName: computerName,
    rows: async () => {
      const { data, error } = await auth.getDb().from('pairings').select(COLUMNS).eq('status', 'active');
      return { data, error: error ? { code: error.code, message: error.message } : null };
    },
    rpc: async (fn, args) => {
      const { data, error } = await auth.getDb().rpc(fn, args);
      return { data, error: error ? { code: error.code, message: error.message } : null };
    },
    revoke: async (linkId) => {
      const jwt = await auth.getAccessToken();
      if (jwt === null) throw Object.assign(new Error('signed out'), { name: 'SignedOut' });
      const res = await fetch(relayRevokeUrl(base, linkId), {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}` },
        signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
      });
      return res.status;
    },
    afterRemove: async () => {
      await syncRemoteLinks();
      remotesChanged();
    },
  });

  ipcMain.handle('remotes_list', () => remotes.list());
  ipcMain.handle('remotes_remove', async (_e, args: unknown) => {
    const id = (args as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || id.length === 0) throw new Error('remotes_remove needs the pairing id');
    await remotes.remove(id);
  });
}
