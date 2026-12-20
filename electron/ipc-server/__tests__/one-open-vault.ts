/** An open-vault registry holding one personal vault, for socket tests of one open vault. */
import { OpenVaultRegistry } from '../../services/open-vaults.js';

export function oneOpenVault<V extends object>(vault: V, file = '/vaults/work.conduit', id = 'lin-work'): OpenVaultRegistry<V> {
  const registry = new OpenVaultRegistry<V>();
  if (!('getFilePath' in vault)) Object.assign(vault, { getFilePath: () => file });
  registry.open({ id, kind: 'personal', vault });
  return registry;
}
