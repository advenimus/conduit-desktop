/** IPC handlers for secret chips in notes and knowledge articles (docs/KNOWLEDGE_BASE.md 3). */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { readEmbedded } from '../services/knowledge/kb-model.js';
import {
  cleanupOrphans,
  createEmbeddedSecret,
  encryptAllPlaintext,
  ownedSecrets,
  updateWithSecrets,
} from '../services/secrets/embedded-secrets.js';
import { generateSecret, type GenerateOptions } from '../services/secrets/secret-generate.js';
import { vaultFor } from './named-vault.js';

type Named<T> = T & { vaultId?: unknown };

function requireText(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${name} is required`);
  return value;
}

export function registerSecretHandlers(): void {
  const state = AppState.getInstance();
  const vault = (args: Named<object>, channel: string) => vaultFor(state, args, channel).vault;
  const changedBy = () => state.authService?.getAuthState()?.user?.email ?? null;

  ipcMain.handle('secret_create', async (_e, args: Named<{ owner_id: string; label: string; value?: string; generate?: GenerateOptions }>) => {
    const v = vault(args, 'secret_create');
    const value = args.generate ? generateSecret(args.generate) : requireText(args.value, 'value');
    return createEmbeddedSecret(v, requireText(args.owner_id, 'owner_id'), args.label ?? '', value, { unusedUntilSaved: true });
  });

  ipcMain.handle('secret_rename', async (_e, args: Named<{ id: string; label: string }>) => {
    const v = vault(args, 'secret_rename');
    const entry = v.getEntryMeta(args.id);
    const embedded = readEmbedded(entry.config);
    if (!embedded) throw new Error('Not an embedded secret');
    const label = requireText(args.label?.trim(), 'label').slice(0, 80);
    return v.updateEntry(args.id, { name: label, config: { ...entry.config, embedded: { ...embedded, label } } });
  });

  ipcMain.handle('secret_set_value', async (_e, args: Named<{ id: string; value: string }>) => {
    const v = vault(args, 'secret_set_value');
    const current = v.getEntry(args.id);
    if (!readEmbedded(current.config)) throw new Error('Not an embedded secret');
    v.recordPasswordHistory(args.id, current.username, current.password, changedBy());
    return v.updateEntry(args.id, { password: requireText(args.value, 'value') });
  });

  ipcMain.handle('secret_list_owned', async (_e, args: Named<{ owner_id: string }>) =>
    ownedSecrets(vault(args, 'secret_list_owned'), args.owner_id).map((s) => ({ id: s.id, name: s.name, embedded: readEmbedded(s.config) })),
  );

  ipcMain.handle('secret_cleanup_orphans', async (_e, args: Named<{ owner_id: string }>) => cleanupOrphans(vault(args, 'secret_cleanup_orphans'), args.owner_id));

  ipcMain.handle('secret_encrypt_entry', async (_e, args: Named<{ id: string }>) => {
    const v = vault(args, 'secret_encrypt_entry');
    const entry = v.getEntryMeta(args.id);
    return updateWithSecrets(v, args.id, { notes: entry.notes, config: entry.config }).converted;
  });

  ipcMain.handle('secret_encrypt_all', async (_e, args?: Named<object>) => encryptAllPlaintext(vault(args ?? {}, 'secret_encrypt_all')));
}
