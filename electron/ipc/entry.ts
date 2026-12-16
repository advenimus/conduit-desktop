/**
 * IPC handlers for unified entry CRUD. Each call names the open vault it acts on. Saved secrets
 * are write-only here: answers say which are saved, and plain-text secrets in text are tokens.
 */

import { ipcMain, shell, app } from 'electron';
import { AppState } from '../services/state.js';
import type { ConduitVault } from '../services/vault/vault.js';
import * as path from 'path';
import * as fs from 'fs';
import { cloneBorrowedSecrets, createWithSecrets, updateWithSecrets } from '../services/secrets/embedded-secrets.js';
import { buildRdpFileText, rdpFileGatewayConfig } from '../services/rdp/rdp-file.js';
import { listedVault, logVaultAudit, vaultFor, type TargetVault } from './named-vault.js';
import { entryForWindow, metaForWindow, restoredWindowText } from '../services/window-secrets.js';
import { isMemoryEntry } from '../services/memory/memory-model.js';
import { pinSavedEntry } from '../services/secrets/saved-entry-pins.js';
import { loginPatternInConfig, loginPatternProblem } from '../services/web/login-pattern.js';

type Named<T> = T & { vaultId?: unknown };

const UNCOUNTED_TYPES: ReadonlySet<string> = new Set(['credential', 'document']);

/** Refuses a new connection entry past the plan's limit; team vaults and local mode have none. */
function checkConnectionLimit(state: AppState, target: TargetVault<ConduitVault>, entryType: string): void {
  if (target.kind === 'team' || UNCOUNTED_TYPES.has(entryType)) return;
  const authState = state.authService?.getAuthState();
  if (!authState || authState.authMode === 'local' || !authState.profile) return;
  const maxConn = typeof authState.profile.tier?.features?.max_connections === 'number'
    ? authState.profile.tier.features.max_connections as number
    : 0;
  if (maxConn === -1) return;
  const connectionCount = target.vault.listEntries().filter((e) => !UNCOUNTED_TYPES.has(e.entry_type)).length;
  if (connectionCount >= maxConn) throw new Error('TIER_LIMIT_REACHED');
}

const MEMORY_REFUSAL = 'This entry is a memory. Memories are opened and changed only through Settings, Memory and the chat notes.';

/** The entry `id`, refused when it is a memory: the window never gets or changes one as an entry (spec M4.1). */
/** A login address pattern that could not run is refused when saved, with the reason. */
function checkLoginPattern(config: unknown): void {
  const problem = loginPatternProblem(loginPatternInConfig(config));
  if (problem !== null) throw new Error(problem);
}

function entryNotMemory(vault: ConduitVault, id: string): ReturnType<ConduitVault['getEntryMeta']> {
  const meta = vault.getEntryMeta(id);
  if (isMemoryEntry(meta)) throw new Error(MEMORY_REFUSAL);
  return meta;
}

export function registerEntryHandlers(): void {
  const state = AppState.getInstance();

  // ── entry_list ──────────────────────────────────────────────────
  ipcMain.handle('entry_list', async (_e, args?: Named<object>) => {
    return (listedVault(state, args)?.listEntries() ?? []).filter((e) => !isMemoryEntry(e)).map(metaForWindow);
  });

  // ── entry_get (which secrets are saved, never their values) ───
  ipcMain.handle('entry_get', async (_e, args: Named<{ id: string }>) => {
    const { vault } = vaultFor(state, args);
    entryNotMemory(vault, args.id);
    return entryForWindow(vault.getEntry(args.id));
  });

  // ── entry_create ──────────────────────────────────────────────
  ipcMain.handle('entry_create', async (_e, args: Named<{
    name: string;
    entry_type: string;
    folder_id?: string | null;
    parent_entry_id?: string | null;
    host?: string | null;
    port?: number | null;
    credential_id?: string | null;
    username?: string | null;
    password?: string | null;
    domain?: string | null;
    private_key?: string | null;
    icon?: string | null;
    color?: string | null;
    config?: Record<string, unknown>;
    tags?: string[];
    notes?: string | null;
    credential_type?: string | null;
    totp_secret?: string | null;
  }>) => {
    const target = vaultFor(state, args);
    checkConnectionLimit(state, target, args.entry_type);
    checkLoginPattern(args.config);

    const { entry, converted } = createWithSecrets(target.vault, {
      name: args.name,
      entry_type: args.entry_type as 'ssh' | 'rdp' | 'vnc' | 'web' | 'credential' | 'command',
      folder_id: args.folder_id,
      parent_entry_id: args.parent_entry_id,
      host: args.host,
      port: args.port,
      credential_id: args.credential_id,
      username: args.username,
      password: args.password,
      domain: args.domain,
      private_key: args.private_key,
      icon: args.icon,
      color: args.color,
      config: args.config,
      tags: args.tags,
      notes: args.notes,
      credential_type: args.credential_type,
      totp_secret: args.totp_secret,
    });
    pinSavedEntry(state.destinationPins, { kind: target.kind, vaultId: target.id }, target.vault, entry.id, 'created');

    logVaultAudit(state, target, {
      action: 'entry_create', targetType: 'entry',
      targetId: entry.id, targetName: entry.name,
      details: { entry_type: args.entry_type, folder_id: args.folder_id ?? null },
    });

    return { ...metaForWindow(entry), secrets_converted: converted };
  });

  // ── entry_duplicate ────────────────────────────────────────────
  ipcMain.handle('entry_duplicate', async (_e, args: Named<{ id: string }>) => {
    const target = vaultFor(state, args);
    const vault = target.vault;
    entryNotMemory(vault, args.id);
    const original = vault.getEntryMeta(args.id);
    checkConnectionLimit(state, target, original.entry_type);

    const duplicated = vault.duplicateEntry(args.id);
    const entry = cloneBorrowedSecrets(vault, args.id, duplicated.id) > 0 ? vault.getEntryMeta(duplicated.id) : duplicated;

    logVaultAudit(state, target, {
      action: 'entry_duplicate', targetType: 'entry',
      targetId: entry.id, targetName: entry.name,
      details: { source_entry_id: args.id, entry_type: entry.entry_type },
    });

    return metaForWindow(entry);
  });

  // ── entry_update ──────────────────────────────────────────────
  ipcMain.handle('entry_update', async (_e, args: Named<{
    id: string;
    name?: string;
    entry_type?: string;
    folder_id?: string | null;
    parent_entry_id?: string | null;
    sort_order?: number;
    host?: string | null;
    port?: number | null;
    credential_id?: string | null;
    username?: string | null;
    password?: string | null;
    domain?: string | null;
    private_key?: string | null;
    icon?: string | null;
    color?: string | null;
    config?: Record<string, unknown>;
    tags?: string[];
    is_favorite?: boolean;
    notes?: string | null;
    credential_type?: string | null;
    totp_secret?: string | null;
  }>) => {
    const target = vaultFor(state, args);
    const vault = target.vault;
    const { id, vaultId: _vaultId, ...sent } = args;
    checkLoginPattern(sent.config);
    const before = entryNotMemory(vault, id);
    const input = restoredWindowText(before, sent);
    const previousName = before.name;

    // Record password history if password or username is changing
    let passwordChanging = false;
    let usernameChanging = false;
    try {
      const existing = vault.getEntry(id);
      passwordChanging = input.password !== undefined && input.password !== existing.password;
      usernameChanging = input.username !== undefined && input.username !== existing.username;
      if (passwordChanging || usernameChanging) {
        const authState = state.authService?.getAuthState();
        const changedBy = authState?.user?.email ?? null;
        vault.recordPasswordHistory(id, existing.username, existing.password, changedBy);
      }
    } catch (err) {
      // The change itself still saves: a history that cannot be written must not block a new password.
      console.warn('[entry] the old password could not be kept in the history', { name: err instanceof Error ? err.name : 'Error' });
    }

    const { entry: result, converted } = updateWithSecrets(
      vault,
      id,
      input as Parameters<ConduitVault['updateEntry']>[1],
    );
    pinSavedEntry(state.destinationPins, { kind: target.kind, vaultId: target.id }, vault, id, input);

    if (passwordChanging || usernameChanging) {
      logVaultAudit(state, target, {
        action: 'password_changed',
        targetType: 'entry',
        targetId: id,
        targetName: result.name,
        details: {
          fields_changed: [
            ...(passwordChanging ? ['password'] : []),
            ...(usernameChanging ? ['username'] : []),
          ],
        },
      });
    }

    const changedFields = Object.keys(input);
    logVaultAudit(state, target, {
      action: 'entry_update', targetType: 'entry',
      targetId: id, targetName: result.name,
      details: {
        changed_fields: changedFields,
        ...(previousName && previousName !== result.name ? { previous_name: previousName } : {}),
      },
    });

    return { ...metaForWindow(result), secrets_converted: converted };
  });

  // ── entry_delete ──────────────────────────────────────────────
  ipcMain.handle('entry_delete', async (_e, args: Named<{ id: string }>) => {
    const target = vaultFor(state, args);
    const { name: entryName, entry_type: entryType } = entryNotMemory(target.vault, args.id);

    target.vault.deleteEntry(args.id);

    logVaultAudit(state, target, {
      action: 'entry_delete', targetType: 'entry',
      targetId: args.id, targetName: entryName,
      details: { entry_type: entryType },
    });
  });

  // ── entry_move ────────────────────────────────────────────────
  // Accepts either { folder_id } (move into a folder / root) or
  // { parent_entry_id } (nest under another entry). Both undefined is a no-op.
  ipcMain.handle('entry_move', async (
    _e,
    args: Named<{ id: string; folder_id?: string | null; parent_entry_id?: string | null }>,
  ) => {
    const target = vaultFor(state, args);
    const vault = target.vault;
    const meta = entryNotMemory(vault, args.id);

    let result;
    const changedFields: string[] = [];

    if (args.parent_entry_id !== undefined && args.parent_entry_id !== null) {
      result = vault.moveEntryUnderEntry(args.id, args.parent_entry_id);
      changedFields.push('parent_entry_id');
    } else {
      // folder_id may be string | null (root) | undefined (no change)
      const folderId = args.folder_id ?? null;
      result = vault.moveEntry(args.id, folderId);
      changedFields.push('folder_id');
    }

    logVaultAudit(state, target, {
      action: 'entry_update', targetType: 'entry',
      targetId: args.id, targetName: meta.name,
      details: {
        changed_fields: changedFields,
        previous_folder_id: meta.folder_id ?? null,
        previous_parent_entry_id: meta.parent_entry_id ?? null,
        new_folder_id: result.folder_id,
        new_parent_entry_id: result.parent_entry_id,
      },
    });

    return metaForWindow(result);
  });

  // ── entry_open_external ─────────────────────────────────────
  ipcMain.handle('entry_open_external', async (_e, args: Named<{ id: string }>) => {
    const target = vaultFor(state, args);
    const entry = target.vault.getEntryMeta(args.id);
    if (!entry) throw new Error(`Entry not found: ${args.id}`);

    const host = entry.host ?? 'localhost';
    const port = entry.port;

    switch (entry.entry_type) {
      case 'web': {
        let url = host;
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
        console.log(`[entry] open_external: type=web url=${url} entry=${entry.id.slice(0, 8)}`);
        await shell.openExternal(url);
        break;
      }
      case 'ssh': {
        const user = entry.username ?? '';
        const sshUrl = user
          ? `ssh://${user}@${host}${port && port !== 22 ? `:${port}` : ''}`
          : `ssh://${host}${port && port !== 22 ? `:${port}` : ''}`;
        console.log(`[entry] open_external: type=ssh url=${sshUrl} entry=${entry.id.slice(0, 8)}`);
        await shell.openExternal(sshUrl);
        break;
      }
      case 'vnc': {
        const vncUrl = `vnc://${host}${port && port !== 5900 ? `:${port}` : ''}`;
        console.log(`[entry] open_external: type=vnc url=${vncUrl} entry=${entry.id.slice(0, 8)}`);
        await shell.openExternal(vncUrl);
        break;
      }
      case 'rdp': {
        const rdpPort = port ?? 3389;
        const gateway = rdpFileGatewayConfig({ getEntry: (id) => target.vault.getEntryMeta(id) }, entry.config);
        const text = buildRdpFileText({
          host,
          port: rdpPort,
          config: (entry.config ?? {}) as Record<string, unknown>,
          gateway,
        });

        const tmpDir = app.getPath('temp');
        const rdpFile = path.join(tmpDir, `conduit-${entry.id.slice(0, 8)}.rdp`);
        fs.writeFileSync(rdpFile, text, 'utf-8');
        console.log(`[entry] open_external: type=rdp file=${rdpFile} entry=${entry.id.slice(0, 8)}`);
        const errMsg = await shell.openPath(rdpFile);
        if (errMsg) throw new Error(`Failed to open RDP file: ${errMsg}`);
        break;
      }
      default:
        throw new Error(`Cannot open externally: unsupported entry type "${entry.entry_type}"`);
    }

    logVaultAudit(state, target, {
      action: 'entry_open_external', targetType: 'entry',
      targetId: entry.id, targetName: entry.name,
      details: { entry_type: entry.entry_type },
    });
  });
}
