/**
 * IPC handlers for identity key management and device authorization.
 *
 * Manages the X25519 identity key pair lifecycle:
 * - Generation, local storage (safeStorage), and server public key upload
 * - Recovery passphrase backup and restore
 * - Device authorization (key transfer between devices)
 */

import { ipcMain } from 'electron';
import crypto from 'node:crypto';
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
import { DeviceRequestKeys, SeenDeviceRequests } from '../services/vault/device-auth-requests.js';
import { deviceAuthCode, identityFingerprint, sameCode } from '../services/vault/identity-codes.js';

export const DEVICE_AUTH_CODE_MISMATCH_MESSAGE =
  "The code doesn't match the one on the new device, so nothing was sent. Deny the request if you didn't start it.";
export const DEVICE_AUTH_CODE_REQUIRED_MESSAGE = 'Type the code shown on the new device.';
export const DEVICE_AUTH_ANSWERED_MESSAGE = 'This request was already answered.';
export const DEVICE_AUTH_RAN_OUT_MESSAGE = 'This request ran out. Ask again on the new device.';
export const DEVICE_AUTH_OTHER_REQUEST_MESSAGE = 'The server answered for another request, so this one was stopped. Try again.';

/** The temporary keys an approval is sealed to. */
const ownRequests = new DeviceRequestKeys();
/** Identity keys that arrived, until the user compared their safety number. */
const receivedKeys = new DeviceRequestKeys();
const seenRequests = new SeenDeviceRequests();

/** Why a request can no longer be answered: the server shows one that ran out to nobody, and an answered one to its account. */
function notPending(request: { status?: unknown } | null): Error {
  const answered = request?.status === 'approved' || request?.status === 'denied';
  return new Error(answered ? DEVICE_AUTH_ANSWERED_MESSAGE : DEVICE_AUTH_RAN_OUT_MESSAGE);
}

function approvedWith(identityPrivateDer: Buffer) {
  return { status: 'approved' as const, fingerprint: identityFingerprint(derivePublicKey(identityPrivateDer)) };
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

  const readRequest = async (requestId: string, userId: string, failed = 'Failed to read the request') => {
    const { data, error } = await state.authService.getDb()
      .from('device_auth_requests')
      .select('*')
      .eq('id', requestId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(`${failed}: ${error.message}`);
    return data ?? null;
  };

  const registerDevice = async (userId: string, publicDer: Buffer): Promise<void> => {
    const { error } = await state.authService.getDb()
      .from('user_public_keys')
      .upsert({
        user_id: userId,
        device_id: getOrCreateDeviceId(userId),
        device_name: os.hostname(),
        public_key_b64: publicDer.toString('base64'),
        key_type: 'x25519',
        is_active: true,
      }, {
        onConflict: 'user_id,device_id',
      });
    if (error) throw new Error(`Failed to register device: ${error.message}`);
  };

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

    const { passphrase, row } = await newRecoveryBackup(privateDer);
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

    const userId = authState.user.id;
    const deviceId = getOrCreateDeviceId(userId);

    const backup = await backupPorts(userId).readBackup();
    if (!backup) {
      throw new Error('No recovery backup found. Generate a new identity key instead.');
    }
    const privateDer = await openRecoveryBackup(backup, passphrase);

    // Store private key locally (user-scoped)
    await storePrivateKey(privateDer, userId);

    const publicDer = derivePublicKey(privateDer);
    await registerDevice(userId, publicDer);

    privateDer.fill(0);
    return { deviceId, publicKeyB64: publicDer.toString('base64') };
  });

  /**
   * Create a device authorization request (new device requesting key transfer).
   * The new device names the request, generates a temporary key pair and waits for approval. The
   * code it shows comes from that name and that key.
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

    // The temporary private key stays in the main process, never sent to the renderer.
    const requestId = crypto.randomUUID();
    ownRequests.hold(requestId, userId, privateDer);
    privateDer.fill(0);

    const { data: request, error } = await db
      .from('device_auth_requests')
      .insert({
        id: requestId,
        user_id: userId,
        requesting_device_id: deviceId,
        requesting_device_name: deviceName,
        requesting_public_key_b64: publicDer.toString('base64'),
        status: 'pending',
      })
      .select('id')
      .single();

    if (request?.id !== requestId) {
      ownRequests.drop(requestId);
      throw new Error(error || !request ? `Failed to create auth request: ${error?.message}` : DEVICE_AUTH_OTHER_REQUEST_MESSAGE);
    }

    return { requestId, code: deviceAuthCode(requestId, publicDer.toString('base64')) };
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
      const request = await readRequest(requestId, authState.user.id, 'Failed to approve request');
      if (request?.status !== 'pending') throw notPending(request);
      if (seenRequests.remaining(requestId) === 0) throw new Error(DEVICE_AUTH_RAN_OUT_MESSAGE);

      if (request.id !== requestId || !sameCode(code, deviceAuthCode(requestId, request.requesting_public_key_b64 as string))) {
        throw new Error(DEVICE_AUTH_CODE_MISMATCH_MESSAGE);
      }

      // Wrap our private key for the requesting device
      const requestingPubDer = Buffer.from(request.requesting_public_key_b64, 'base64');
      const wrapped = wrapVEK(privateDer, requestingPubDer);

      // Update the request with the wrapped key
      const { data: approved, error: updateError } = await db
        .from('device_auth_requests')
        .update({
          status: 'approved',
          encrypted_private_key_b64: wrapped.encryptedVekB64,
          ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64,
        })
        .eq('id', requestId)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();

      if (updateError) {
        throw new Error(`Failed to approve request: ${updateError.message}`);
      }
      if (!approved) throw notPending(await readRequest(requestId, authState.user.id));

      return { success: true };
    } finally {
      privateDer.fill(0);
    }
  });

  /**
   * Check if a device authorization request has been approved.
   * If approved, hold the received identity key and return its safety number: device_auth_confirm
   * stores it. 'expired' once this device dropped its key, whatever the server says; 'failed' when
   * the answer does not open.
   */
  ipcMain.handle('device_auth_check', async (_e, args) => {
    const { requestId } = args as { requestId: string };

    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }
    const userId = authState.user.id;
    const received = receivedKeys.keyOf(requestId, userId);
    if (received) return approvedWith(received);
    if (!ownRequests.keyOf(requestId, userId)) return { status: 'expired' as const };

    const request = await readRequest(requestId, userId);
    // The server no longer shows a request that ran out by its clock.
    if (!request) {
      ownRequests.drop(requestId);
      return { status: 'expired' as const };
    }

    if (request.status === 'pending') {
      return { status: 'pending' as const };
    }

    if (request.status === 'denied') {
      ownRequests.drop(requestId);
      return { status: 'denied' as const };
    }

    if (request.status === 'expired') {
      ownRequests.drop(requestId);
      return { status: 'expired' as const };
    }

    if (request.status === 'approved') {
      const tempPrivateDer = ownRequests.keyOf(requestId, userId);
      if (!tempPrivateDer) {
        // Another check that was under way can have received the key first.
        const arrived = receivedKeys.keyOf(requestId, userId);
        return arrived ? approvedWith(arrived) : { status: 'expired' as const };
      }

      try {
        const identityPrivateDer = unwrapVEK(
          {
            ephemeralPublicKeyB64: request.ephemeral_public_key_b64,
            encryptedVekB64: request.encrypted_private_key_b64,
          },
          tempPrivateDer,
          derivePublicKey(tempPrivateDer),
        );
        const answer = approvedWith(identityPrivateDer);
        receivedKeys.hold(requestId, userId, identityPrivateDer);
        identityPrivateDer.fill(0);
        return answer;
      } catch (err) {
        console.warn('[team-crypto] the approved request could not be opened', { name: err instanceof Error ? err.name : 'Error' });
        return { status: 'failed' as const };
      } finally {
        ownRequests.drop(requestId);
      }
    }

    return { status: request.status as string };
  });

  /**
   * The new device's user compared the safety number of the received key with the other device's.
   * Only a yes registers this device and stores the key; any other answer throws the key away.
   */
  ipcMain.handle('device_auth_confirm', async (_e, args) => {
    const { requestId, matches } = args as { requestId: string; matches?: unknown };

    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }

    if (matches === true) {
      const userId = authState.user.id;
      const received = receivedKeys.keyOf(requestId, userId);
      if (!received) return { status: 'expired' as const };
      const identityPrivateDer = Buffer.from(received);
      try {
        await registerDevice(userId, derivePublicKey(identityPrivateDer));
        await storePrivateKey(identityPrivateDer, userId);
      } finally {
        identityPrivateDer.fill(0);
      }
    }
    receivedKeys.drop(requestId);
    return { status: 'done' as const };
  });

  /**
   * List pending device authorization requests targeting this user
   * (from other devices, not from this device), each with the time left to answer it here.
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
      .neq('requesting_device_id', deviceId);

    return ((data ?? []) as Array<{ id: string }>)
      .map((request) => ({ ...request, remaining_ms: seenRequests.remaining(request.id) }))
      .filter((request) => request.remaining_ms > 0);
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

    const { data, error } = await db
      .from('device_auth_requests')
      .update({ status: 'denied' })
      .eq('id', requestId)
      .eq('user_id', authState.user.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to deny request: ${error.message}`);
    }
    if (!data) throw notPending(await readRequest(requestId, authState.user.id));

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
