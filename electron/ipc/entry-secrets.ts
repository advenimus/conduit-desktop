/**
 * Saved secrets the window uses without receiving them: copying an entry's password, key or
 * current one-time password, showing that code with its time left, and copying or typing a secret
 * chip. Everything is read and done here in the main process.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { resolveRef } from '../services/secrets/secret-resolver.js';
import { chipRefOf, copyableSecret, totpNow, type SecretField } from '../services/window-secrets.js';
import { unlockedEntryVault } from './entry-login.js';
import { vaultFor } from './named-vault.js';
import { typingInto, type TypingTarget } from './type-into.js';
import { handleUserInput } from './user-input.js';
import { secretClipboard } from '../services/secret-clipboard.js';

type Named<T> = T & { vaultId?: unknown };

/** Longer than any password, key or passphrase the window shows. */
const SECRET_COPY_MAX = 64 * 1024;

async function copied(value: string | null): Promise<boolean> {
  if (value === null) return false;
  await secretClipboard().copy(value);
  return true;
}

export function registerEntrySecretHandlers(): void {
  const state = () => AppState.getInstance();
  const entry = (args: Named<{ id: string }>) => unlockedEntryVault(state(), args).vault.getEntry(args.id);

  /** Copies the entry's own password, key or current one-time password. True when there was one. */
  ipcMain.handle('entry_copy_field', async (_e, args: Named<{ id: string; field: SecretField }>) =>
    copied(copyableSecret(entry(args), args.field, Date.now())));

  /** The entry's current one-time password and the seconds until the next; null when it has none. */
  ipcMain.handle('entry_totp_code', async (_e, args: Named<{ id: string }>) => totpNow(entry(args), Date.now()));

  const chipValue = (args: Named<{ ref: unknown }>) => {
    const ref = chipRefOf(args.ref);
    return resolveRef(vaultFor<ConduitVault>(state(), args).vault, ref).value;
  };

  ipcMain.handle('secret_ref_copy', async (_e, args: Named<{ ref: unknown }>) => copied(chipValue(args)));

  /** A secret the window already shows (a generated password or key, a recovery passphrase), copied the same way. */
  ipcMain.handle('secret_copy', async (_e, args: { text?: unknown }) => {
    const text = args?.text;
    if (typeof text !== 'string' || text === '' || text.length > SECRET_COPY_MAX) throw new Error('Nothing to copy.');
    await secretClipboard().copy(text);
  });

  /** Types a chip's value into a session (watch-only rule applies) or, with none named, into the focused app. */
  handleUserInput('secret_ref_type', async (_e, args: Named<{ ref: unknown } & TypingTarget>) => {
    const type = typingInto(args);
    await type(state(), [{ text: chipValue(args), secret: true }]);
  });
}
