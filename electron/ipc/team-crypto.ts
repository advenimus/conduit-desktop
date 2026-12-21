/**
 * IPC handlers for identity key management and device authorization.
 *
 * Manages the X25519 identity key pair lifecycle:
 * - Generation, local storage (safeStorage), and server public key upload
 * - Recovery passphrase backup and restore
 * - Device authorization (key transfer between devices)
 */

import { ipcMain } from 'electron';
import os from 'node:os';
import { AppState } from '../services/state.js';
import {
  generateIdentityKeyPair,
  storePrivateKey,
  loadPrivateKey,
  hasPrivateKey,
  refuseNewKeyWhileOneWaits,
  derivePublicKey,
  getOrCreateDeviceId,
  wrapVEK,
  unwrapVEK,
} from '../services/vault/team-crypto.js';
import { newRecoveryBackup, openRecoveryBackup, recoveryStatus, renewRecoveryBackup, type RecoveryBackupPorts } from '../services/vault/recovery-backup.js';
import { deviceAuthCode, sameCode } from '../services/vault/identity-codes.js';

export const DEVICE_AUTH_CODE_MISMATCH_MESSAGE =
  "The code doesn't match the one on the new device, so nothing was sent. Deny the request if you didn't start it.";
export const DEVICE_AUTH_CODE_REQUIRED_MESSAGE = 'Type the code shown on the new device.';

/** Temp private keys for device auth, keyed by requestId. Never exposed to renderer. */
const pendingDeviceAuthKeys = new Map<string, { key: string; timer: ReturnType<typeof setTimeout> }>();

/** How long to keep a pending key before auto-cleanup (10 minutes). */
const DEVICE_AUTH_KEY_TTL_MS = 10 * 60 * 1000;

function storeTempKey(requestId: string, tempPrivateKeyB64: string): void {
  // Clear any existing entry for this requestId
  clearTempKey(requestId);

  const timer = setTimeout(() => {
    pendingDeviceAuthKeys.delete(requestId);
  }, DEVICE_AUTH_KEY_TTL_MS);

  // Unref so it doesn't keep the process alive
  if (timer.unref) timer.unref();

  pendingDeviceAuthKeys.set(requestId, { key: tempPrivateKeyB64, timer });
}

function retrieveAndClearTempKey(requestId: string): string {
  const entry = pendingDeviceAuthKeys.get(requestId);
  if (!entry) {
    throw new Error('Device auth session not found or expired');
  }
  clearTimeout(entry.timer);
  pendingDeviceAuthKeys.delete(requestId);
  return entry.key;
}

function clearTempKey(requestId: string): void {
  const entry = pendingDeviceAuthKeys.get(requestId);
  if (entry) {
    clearTimeout(entry.timer);
    pendingDeviceAuthKeys.delete(requestId);
  }
}

export function registerTeamCryptoHandlers(): void {
  const state = AppState.getInstance();

  /** The signed-in user's backup row on the server and this device's identity key. */
  const backupPorts = (userId: string): RecoveryBackupPorts => ({
    readBackup: async () => {
      const { data, error } = await state.authService.getDb()
        .from('user_key_backups')
        .select('encrypted_private_key_b64, kdf_salt_b64, kdf_algorithm')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw new Error(`Failed to read the recovery backup: ${error.message}`);
      return data ?? null;
    },
    writeBackup: async (row) => {
      const { error } = await state.authService.getDb()
        .from('user_key_backups')
        .upsert({ user_id: userId, ...row }, { onConflict: 'user_id' });
      if (error) throw new Error(`Failed to store recovery backup: ${error.message}`);
    },
    loadPrivateKey: () => loadPrivateKey(userId),
  });

  /**
   * Generate a new identity key pair, store locally, upload public key,
   * and create a recovery backup on the server.
   *
   * Returns the recovery passphrase for the user to write down.
   */
  ipcMain.handle('identity_key_generate', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    const db = state.authService.getDb();
    const userId = authState.user.id;
    const deviceId = getOrCreateDeviceId(userId);
    const deviceName = os.hostname();

    await refuseNewKeyWhileOneWaits(userId);

    // Generate key pair
    const { privateDer, publicDer } = generateIdentityKeyPair();

    // Store private key locally (encrypted with OS keychain)
    await storePrivateKey(privateDer, userId);

    // Upload public key to the server
    const { error: pubKeyError } = await db
      .from('user_public_keys')
      .upsert({
        user_id: userId,
        device_id: deviceId,
        device_name: deviceName,
        public_key_b64: publicDer.toString('base64'),
        key_type: 'x25519',
        is_active: true,
      }, {
        onConflict: 'user_id,device_id',
      });

    if (pubKeyError) {
      throw new Error(`Failed to upload public key: ${pubKeyError.message}`);
    }

    const { passphrase, row } = newRecoveryBackup(privateDer);
    await backupPorts(userId).writeBackup(row);

    // Zero private key memory
    privateDer.fill(0);

    return {
      recoveryPassphrase: passphrase,
      deviceId,
      publicKeyB64: publicDer.toString('base64'),
    };
  });

  /**
   * Check if a local identity private key exists on this device.
   */
  ipcMain.handle('identity_key_exists', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) return false;
    return await hasPrivateKey(authState.user.id);
  });

  /**
   * Check if the user has a recovery backup on the server.
   * Returns true if they've previously generated an identity key (on any device).
   * Used to distinguish first-time setup (generate key) from returning user (recover key).
   */
  ipcMain.handle('identity_key_has_backup', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      return false;
    }

    const db = state.authService.getDb();
    const { count, error } = await db
      .from('user_key_backups')
      .select('user_id', { count: 'exact', head: true })
      .eq('user_id', authState.user.id);

    if (error) {
      console.warn('[team-crypto] Failed to check key backup:', error.message);
      return false;
    }

    return (count ?? 0) > 0;
  });

  /** Whether the user's recovery backup predates recovery codes, and whether this device can make a new one. */
  ipcMain.handle('identity_key_recovery_status', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) return { hasBackup: false, outdated: false, canRenew: false };
    return recoveryStatus(backupPorts(authState.user.id));
  });

  /** A new recovery passphrase for the user to write down; the old one stops working. */
  ipcMain.handle('identity_key_renew_recovery', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) throw new Error('Not authenticated');
    return { recoveryPassphrase: await renewRecoveryBackup(backupPorts(authState.user.id)) };
  });

  /**
   * Get the local identity public key (derived from stored private key).
   */
  ipcMain.handle('identity_key_get_public', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) return null;
    const privateDer = await loadPrivateKey(authState.user.id);
    if (!privateDer) return null;

    const publicDer = derivePublicKey(privateDer);
    return publicDer.toString('base64');
  });

  /**
   * Recover identity key from recovery passphrase.
   * Downloads the encrypted backup from the server, decrypts it,
   * stores the private key locally, and registers this device's public key.
   */
  ipcMain.handle('identity_key_recover', async (_e, args) => {
    const { passphrase } = args as { passphrase: string };

    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    const db = state.authService.getDb();
    const userId = authState.user.id;
    const deviceId = getOrCreateDeviceId(userId);
    const deviceName = os.hostname();

    const backup = await backupPorts(userId).readBackup();
    if (!backup) {
      throw new Error('No recovery backup found. Generate a new identity key instead.');
    }
    const privateDer = openRecoveryBackup(backup, passphrase);

    // Store private key locally (user-scoped)
    await storePrivateKey(privateDer, userId);

    // Register this device's public key
    const publicDer = derivePublicKey(privateDer);
    const { error: pubKeyError } = await db
      .from('user_public_keys')
      .upsert({
        user_id: userId,
        device_id: deviceId,
        device_name: deviceName,
        public_key_b64: publicDer.toString('base64'),
        key_type: 'x25519',
        is_active: true,
      }, {
        onConflict: 'user_id,device_id',
      });

    if (pubKeyError) {
      throw new Error(`Failed to register device: ${pubKeyError.message}`);
    }

    privateDer.fill(0);
    return { deviceId, publicKeyB64: publicDer.toString('base64') };
  });

  /**
   * Create a device authorization request (new device requesting key transfer).
   * The new device generates a temporary key pair and waits for approval. Its code comes from the
   * key it made and the request id, never from the server, so the approver's code matches it only
   * for this device's key.
   */
  ipcMain.handle('device_auth_request', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    const db = state.authService.getDb();
    const userId = authState.user.id;
    const deviceId = getOrCreateDeviceId(userId);
    const deviceName = os.hostname();

    // Generate temporary key pair for this request
    const { privateDer, publicDer } = generateIdentityKeyPair();

    const tempPrivateKeyB64 = privateDer.toString('base64');
    privateDer.fill(0);

    const { data: request, error } = await db
      .from('device_auth_requests')
      .insert({
        user_id: userId,
        requesting_device_id: deviceId,
        requesting_device_name: deviceName,
        requesting_public_key_b64: publicDer.toString('base64'),
        status: 'pending',
      })
      .select('id')
      .single();

    if (error || !request) {
      throw new Error(`Failed to create auth request: ${error?.message}`);
    }

    // Store temp private key in main process only — never sent to renderer
    storeTempKey(request.id, tempPrivateKeyB64);

    return {
      requestId: request.id,
      code: deviceAuthCode(request.id as string, publicDer.toString('base64')),
    };
  });

  /**
   * Approve a device authorization request (existing device approving new device).
   * Wraps the identity private key for the requesting device's temporary public key, only when the
   * code the user typed is the code of that key and request (the one the new device shows).
   */
  ipcMain.handle('device_auth_approve', async (_e, args) => {
    const { requestId, code } = (args ?? {}) as { requestId?: unknown; code?: unknown };
    if (typeof requestId !== 'string' || requestId === '') throw new Error('Authorization request not found or already processed');
    if (typeof code !== 'string' || code.trim() === '') throw new Error(DEVICE_AUTH_CODE_REQUIRED_MESSAGE);

    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    const db = state.authService.getDb();

    // Load our private key
    const privateDer = await loadPrivateKey(authState.user.id);
    if (!privateDer) {
      throw new Error('No local identity key found');
    }

    try {
      // Fetch the request to get the requesting device's public key
      const { data: request, error: fetchError } = await db
        .from('device_auth_requests')
        .select('*')
        .eq('id', requestId)
        .eq('user_id', authState.user.id)
        .eq('status', 'pending')
        .single();

      if (fetchError || !request) {
        throw new Error('Authorization request not found or already processed');
      }

      if (request.id !== requestId || !sameCode(code, deviceAuthCode(requestId, request.requesting_public_key_b64 as string))) {
        throw new Error(DEVICE_AUTH_CODE_MISMATCH_MESSAGE);
      }

      // Wrap our private key for the requesting device
      const requestingPubDer = Buffer.from(request.requesting_public_key_b64, 'base64');
      const wrapped = wrapVEK(privateDer, requestingPubDer);

      // Update the request with the wrapped key
      const { error: updateError } = await db
        .from('device_auth_requests')
        .update({
          status: 'approved',
          encrypted_private_key_b64: wrapped.encryptedVekB64,
          ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64,
        })
        .eq('id', requestId);

      if (updateError) {
        throw new Error(`Failed to approve request: ${updateError.message}`);
      }

      return { success: true };
    } finally {
      privateDer.fill(0);
    }
  });

  /**
   * Check if a device authorization request has been approved.
   * If approved, unwrap the private key and store it locally.
   */
  ipcMain.handle('device_auth_check', async (_e, args) => {
    const { requestId } = args as { requestId: string };

    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    const db = state.authService.getDb();

    const { data: request, error } = await db
      .from('device_auth_requests')
      .select('*')
      .eq('id', requestId)
      .eq('user_id', authState.user.id)
      .single();

    if (error || !request) {
      throw new Error('Authorization request not found');
    }

    if (request.status === 'pending') {
      return { status: 'pending' as const };
    }

    if (request.status === 'denied') {
      clearTempKey(requestId);
      return { status: 'denied' as const };
    }

    if (request.status === 'expired') {
      clearTempKey(requestId);
      return { status: 'expired' as const };
    }

    if (request.status === 'approved') {
      if (!request.encrypted_private_key_b64 || !request.ephemeral_public_key_b64) {
        throw new Error('Approved request missing key data');
      }

      // Retrieve temp private key from main-process store
      const tempPrivateKeyB64 = retrieveAndClearTempKey(requestId);

      // Unwrap the private key
      const tempPrivateDer = Buffer.from(tempPrivateKeyB64, 'base64');
      const tempPublicDer = derivePublicKey(tempPrivateDer);

      const identityPrivateDer = unwrapVEK(
        {
          ephemeralPublicKeyB64: request.ephemeral_public_key_b64,
          encryptedVekB64: request.encrypted_private_key_b64,
        },
        tempPrivateDer,
        tempPublicDer,
      );

      // Store the identity private key locally (user-scoped)
      await storePrivateKey(identityPrivateDer, authState.user.id);

      // Register this device's public key
      const deviceId = getOrCreateDeviceId(authState.user.id);
      const deviceName = os.hostname();
      const publicDer = derivePublicKey(identityPrivateDer);

      await db
        .from('user_public_keys')
        .upsert({
          user_id: authState.user.id,
          device_id: deviceId,
          device_name: deviceName,
          public_key_b64: publicDer.toString('base64'),
          key_type: 'x25519',
          is_active: true,
        }, {
          onConflict: 'user_id,device_id',
        });

      tempPrivateDer.fill(0);
      identityPrivateDer.fill(0);

      return { status: 'approved' as const };
    }

    return { status: request.status as string };
  });

  /**
   * List pending device authorization requests targeting this user
   * (from other devices, not from this device).
   */
  ipcMain.handle('device_auth_list_pending', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) return [];

    // Only list requests if we have a key (can actually approve)
    if (!(await hasPrivateKey(authState.user.id))) return [];

    const db = state.authService.getDb();
    const deviceId = getOrCreateDeviceId(authState.user.id);

    const { data } = await db
      .from('device_auth_requests')
      .select('id, requesting_device_name, created_at')
      .eq('user_id', authState.user.id)
      .eq('status', 'pending')
      .neq('requesting_device_id', deviceId)
      .gt('expires_at', new Date().toISOString());

    return data ?? [];
  });

  /**
   * Deny a device authorization request.
   */
  ipcMain.handle('device_auth_deny', async (_e, args) => {
    const { requestId } = args as { requestId: string };

    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    const db = state.authService.getDb();

    const { error } = await db
      .from('device_auth_requests')
      .update({ status: 'denied' })
      .eq('id', requestId)
      .eq('user_id', authState.user.id)
      .eq('status', 'pending');

    if (error) {
      throw new Error(`Failed to deny request: ${error.message}`);
    }

    return { success: true };
  });

  /**
   * Get the current device ID.
   */
  ipcMain.handle('identity_get_device_id', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }
    return getOrCreateDeviceId(authState.user.id);
  });
}
