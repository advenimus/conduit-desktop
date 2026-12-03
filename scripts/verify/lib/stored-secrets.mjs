// What a device's open vaults store, read in its main process. Saved secrets never reach the window,
// so checks that compare a stored password, key or seed read them here.

import { mainEval } from './ui.mjs';

/**
 * Runs `fn(state, arg)` in the main process with the app's own AppState: the module is imported by
 * the same file URL the app loaded, so it is the same instance.
 */
function withState(device, fn, arg, label) {
  return mainEval(
    device,
    async (_electron, { source, arg: inner }) => {
      const { pathToFileURL } = await globalThis.__cvImport('node:url');
      const url = new URL('./services/state.js', pathToFileURL(process.env.CV_MAIN_JS)).href;
      const { AppState } = await globalThis.__cvImport(url);
      // eslint-disable-next-line no-new-func
      return new Function('state', 'arg', `return (${source})(state, arg);`)(AppState.getInstance(), inner);
    },
    { source: fn.toString(), arg },
    { label },
  );
}

/** {password, private_key, totp_secret, ...} of entry `id` as stored in whichever open vault holds it; null when none does. */
export function storedEntry(device, id) {
  return withState(device, (state, entryId) => {
    for (const open of state.openVaults.list()) {
      if (!open.vault.isUnlocked()) continue;
      try {
        return open.vault.getEntry(entryId);
      } catch {
        // Not in this vault.
      }
    }
    return null;
  }, id, `read stored entry ${id}`);
}

/** Password history of entry `id` as stored, newest first, with the old passwords. */
export function storedHistory(device, id) {
  return withState(device, (state, entryId) => {
    for (const open of state.openVaults.list()) {
      if (!open.vault.isUnlocked()) continue;
      try {
        open.vault.getEntryMeta(entryId);
        return open.vault.listPasswordHistory(entryId);
      } catch {
        // Not in this vault.
      }
    }
    return [];
  }, id, `read stored history ${id}`);
}

/**
 * Writes an entry straight into the vault in front, as a row synced from an older app arrives:
 * no conversion of !!secrets!! in its notes. Returns its id.
 */
export function storeRawEntry(device, input) {
  return withState(device, (state, fields) => {
    const open = state.openVaults.get(state.openVaults.activeId());
    return open.vault.createEntry(fields).id;
  }, input, 'store a raw entry');
}
