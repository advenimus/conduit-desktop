/** IPC handlers for credential entries (the legacy credential calls). Each call names the open vault it acts on. */

import { ipcMain } from 'electron';
import type { AppState } from '../services/state.js';
import { listedVault, logVaultAudit, vaultFor } from './named-vault.js';
import { credentialForWindow } from '../services/window-secrets.js';

type CredentialArgs = { vaultId?: unknown };

export function registerCredentialHandlers(state: AppState): void {
  // ── Credential CRUD (legacy compat) ──────────────────────────────

  ipcMain.handle('credential_list', async (_e, args?: { vaultId?: unknown }) => {
    return listedVault(state, args)?.listCredentials() ?? [];
  });

  ipcMain.handle('credential_get', async (_e, args: CredentialArgs) => {
    const { id } = args as { id: string };
    return credentialForWindow(vaultFor(state, args).vault.getCredential(id));
  });

  ipcMain.handle('credential_create', async (_e, args: CredentialArgs) => {
    const { name, username, password, domain, private_key, totp_secret, tags, credential_type, public_key, fingerprint, totp_issuer, totp_label, totp_algorithm, totp_digits, totp_period, ssh_auth_method } = args as {
      name: string;
      username?: string | null;
      password?: string | null;
      domain?: string | null;
      private_key?: string | null;
      totp_secret?: string | null;
      tags?: string[];
      credential_type?: string | null;
      public_key?: string | null;
      fingerprint?: string | null;
      totp_issuer?: string | null;
      totp_label?: string | null;
      totp_algorithm?: string | null;
      totp_digits?: number | null;
      totp_period?: number | null;
      ssh_auth_method?: string | null;
    };

    // Build config object from metadata (non-secret data stored in config JSON)
    const config: Record<string, unknown> = {};
    if (public_key) config.public_key = public_key;
    if (fingerprint) config.fingerprint = fingerprint;
    if (totp_issuer) config.totp_issuer = totp_issuer;
    if (totp_label) config.totp_label = totp_label;
    if (totp_algorithm) config.totp_algorithm = totp_algorithm;
    if (totp_digits) config.totp_digits = totp_digits;
    if (totp_period) config.totp_period = totp_period;
    if (ssh_auth_method) config.ssh_auth_method = ssh_auth_method;

    const credential = vaultFor(state, args).vault.createCredential({
      name,
      username,
      password,
      domain,
      private_key,
      totp_secret,
      tags: tags ?? [],
      credential_type: credential_type ?? null,
      config: Object.keys(config).length > 0 ? config : undefined,
    });

    return {
      id: credential.id,
      name: credential.name,
      username: credential.username,
      domain: credential.domain,
      tags: credential.tags,
      credential_type: credential.credential_type ?? null,
      created_at: credential.created_at,
    };
  });

  ipcMain.handle('credential_update', async (_e, args: CredentialArgs) => {
    const { id, name, username, password, domain, private_key, totp_secret, tags, credential_type, public_key, fingerprint, totp_issuer, totp_label, totp_algorithm, totp_digits, totp_period, ssh_auth_method } = args as {
      id: string;
      name?: string;
      username?: string | null;
      password?: string | null;
      domain?: string | null;
      private_key?: string | null;
      totp_secret?: string | null;
      tags?: string[];
      credential_type?: string | null;
      public_key?: string | null;
      fingerprint?: string | null;
      totp_issuer?: string | null;
      totp_label?: string | null;
      totp_algorithm?: string | null;
      totp_digits?: number | null;
      totp_period?: number | null;
      ssh_auth_method?: string | null;
    };

    const target = vaultFor(state, args);

    // Build config update from metadata
    const hasConfigUpdates = public_key !== undefined || fingerprint !== undefined
      || totp_issuer !== undefined || totp_label !== undefined || totp_algorithm !== undefined
      || totp_digits !== undefined || totp_period !== undefined
      || ssh_auth_method !== undefined;

    let config: Record<string, unknown> | undefined;
    if (hasConfigUpdates) {
      // Fetch existing config to merge
      const existing = target.vault.getCredential(id);
      const existingConfig = (existing as Record<string, unknown>).config as Record<string, unknown> ?? {};
      config = { ...existingConfig };
      if (public_key !== undefined) config.public_key = public_key;
      if (fingerprint !== undefined) config.fingerprint = fingerprint;
      if (totp_issuer !== undefined) config.totp_issuer = totp_issuer || undefined;
      if (totp_label !== undefined) config.totp_label = totp_label || undefined;
      if (totp_algorithm !== undefined) config.totp_algorithm = totp_algorithm || undefined;
      if (totp_digits !== undefined) config.totp_digits = totp_digits || undefined;
      if (totp_period !== undefined) config.totp_period = totp_period || undefined;
      if (ssh_auth_method !== undefined) config.ssh_auth_method = ssh_auth_method || undefined;
    }

    // Record password history if password or username is changing
    let passwordChanging = false;
    let usernameChanging = false;
    try {
      if (password !== undefined || username !== undefined) {
        const existing = target.vault.getEntry(id);
        passwordChanging = password !== undefined && password !== existing.password;
        usernameChanging = username !== undefined && username !== existing.username;
        if (passwordChanging || usernameChanging) {
          const authState = state.authService?.getAuthState();
          const changedBy = authState?.user?.email ?? null;
          target.vault.recordPasswordHistory(id, existing.username, existing.password, changedBy);
        }
      }
    } catch (err) {
      // The change itself still saves: a history that cannot be written must not block a new password.
      console.warn('[credential] the old password could not be kept in the history', { name: err instanceof Error ? err.name : 'Error' });
    }

    const credential = target.vault.updateCredential(id, {
      name,
      username,
      password,
      domain,
      private_key,
      totp_secret,
      tags,
      credential_type,
      config,
    });

    if (passwordChanging || usernameChanging) {
      logVaultAudit(state, target, {
        action: 'password_changed',
        targetType: 'entry',
        targetId: id,
        targetName: credential.name,
        details: {
          fields_changed: [
            ...(passwordChanging ? ['password'] : []),
            ...(usernameChanging ? ['username'] : []),
          ],
        },
      });
    }

    return {
      id: credential.id,
      name: credential.name,
      username: credential.username,
      domain: credential.domain,
      tags: credential.tags,
      credential_type: credential.credential_type ?? null,
      created_at: credential.created_at,
    };
  });

  ipcMain.handle('credential_delete', async (_e, args: CredentialArgs) => {
    const { id } = args as { id: string };
    vaultFor(state, args).vault.deleteCredential(id);
  });
}
