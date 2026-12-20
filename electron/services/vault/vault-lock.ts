/**
 * Cloud-based vault locking service.
 *
 * Provides exclusive-access locking for Pro plan users via the server.
 * Team plan users skip locking entirely (concurrent access allowed).
 *
 * Lock lifecycle:
 *   acquireCloudLock() → heartbeat every 30s → releaseCloudLock()
 *
 * Lock expiry: 60s. Heartbeat extends by 60s each tick.
 * If the app crashes, the lock auto-expires and others can acquire it.
 */

import type { ConduitDb } from '../backend/conduit-db.js';
import type { AuthService } from '../auth/auth-service.js';
import { getOrCreateDeviceId } from './team-crypto.js';

/** How long a lock is valid before it expires (ms). */
const LOCK_TTL_MS = 60_000;

/** How often to renew the lock (ms). */
const HEARTBEAT_INTERVAL_MS = 30_000;

export interface LockStatus {
  isLocked: boolean;
  lockedBy: string | null;
  userEmail: string | null;
  lockedAt: string | null;
  expiresAt: string | null;
  isOwnLock: boolean;
}

export interface AcquireLockResult {
  success: boolean;
  /** If locked by someone else, their info. */
  lockedBy?: string;
  userEmail?: string;
  lockedAt?: string;
}

export class VaultLockService {
  private authService: AuthService;
  /** One heartbeat per held vault: a second team vault must not let the first one's lock expire. */
  private readonly heartbeats = new Map<string, ReturnType<typeof setInterval>>();
  private lockedVaultId: string | null = null;

  constructor(authService: AuthService) {
    this.authService = authService;
  }

  /**
   * Try to acquire an exclusive cloud lock on a vault.
   *
   * - If no lock exists or the existing lock is expired, acquires it.
   * - If locked by someone else and not expired, returns failure with lock info.
   * - Starts heartbeat on success.
   */
  async acquireCloudLock(vaultId: string): Promise<AcquireLockResult> {
    const db = this.authService.getDb();
    const userId = this.requireUserId();
    const userEmail = this.authService.getAuthState().user?.email ?? 'unknown';
    const deviceId = getOrCreateDeviceId(userId);

    const now = new Date();
    const newExpiry = new Date(now.getTime() + LOCK_TTL_MS).toISOString();
    const lockRow = {
      vault_id: vaultId,
      locked_by: userId,
      locked_at: now.toISOString(),
      expires_at: newExpiry,
      device_id: deviceId,
      user_email: userEmail,
    };

    // Attempt atomic INSERT first — succeeds if no lock row exists
    const { error: insertError } = await db
      .from('vault_locks')
      .insert(lockRow);

    if (!insertError) {
      // No existing lock — we acquired it
      this.lockedVaultId = vaultId;
      this.startHeartbeat(db, vaultId, userId);
      return { success: true };
    }

    // INSERT failed (unique constraint) — a lock row exists. Fetch it.
    const { data: existing } = await db
      .from('vault_locks')
      .select('*')
      .eq('vault_id', vaultId)
      .single();

    if (!existing) {
      // Row disappeared between INSERT failure and SELECT — retry once
      const { error: retryError } = await db
        .from('vault_locks')
        .insert(lockRow);

      if (retryError) {
        return { success: false };
      }

      this.lockedVaultId = vaultId;
      this.startHeartbeat(db, vaultId, userId);
      return { success: true };
    }

    const isOwnLock = existing.locked_by === userId;
    const expiresAt = new Date(existing.expires_at as string);
    const isExpired = expiresAt < now;

    if (!isExpired && !isOwnLock) {
      // Locked by someone else and not expired
      return {
        success: false,
        lockedBy: existing.locked_by as string,
        userEmail: existing.user_email as string | undefined,
        lockedAt: existing.locked_at as string,
      };
    }

    if (isOwnLock) {
      // Our own lock — update expiry
      const { error: updateError } = await db
        .from('vault_locks')
        .update({
          locked_at: now.toISOString(),
          expires_at: newExpiry,
          device_id: deviceId,
        })
        .eq('vault_id', vaultId)
        .eq('locked_by', userId);

      if (updateError) {
        return { success: false };
      }
    } else {
      // Expired lock held by someone else — delete then insert
      const { error: deleteError } = await db
        .from('vault_locks')
        .delete()
        .eq('vault_id', vaultId)
        .eq('locked_by', existing.locked_by as string);

      if (deleteError) {
        return { success: false };
      }

      const { error: reinsertError } = await db
        .from('vault_locks')
        .insert(lockRow);

      if (reinsertError) {
        // Another process grabbed it between delete and insert
        return { success: false };
      }
    }

    // Success — start heartbeat
    this.lockedVaultId = vaultId;
    this.startHeartbeat(db, vaultId, userId);

    return { success: true };
  }

  /**
   * Release the cloud lock for a vault.
   */
  async releaseCloudLock(vaultId?: string): Promise<void> {
    const id = vaultId ?? this.lockedVaultId;
    if (!id) return;

    this.stopHeartbeat(id);

    try {
      const db = this.authService.getDb();
      const userId = this.requireUserId();

      await db
        .from('vault_locks')
        .delete()
        .eq('vault_id', id)
        .eq('locked_by', userId);
    } catch (err) {
      console.warn('[vault-lock] Failed to release lock:', err);
    }

    if (this.lockedVaultId === id) this.lockedVaultId = null;
  }

  /** This app holds (and keeps renewing) the cloud lock on `vaultId`. */
  holds(vaultId: string): boolean {
    return this.heartbeats.has(vaultId);
  }

  /**
   * Check the lock status for a vault without acquiring.
   */
  async checkLock(vaultId: string): Promise<LockStatus> {
    const db = this.authService.getDb();
    const userId = this.getUserId();

    const { data } = await db
      .from('vault_locks')
      .select('*')
      .eq('vault_id', vaultId)
      .single();

    if (!data) {
      return {
        isLocked: false,
        lockedBy: null,
        userEmail: null,
        lockedAt: null,
        expiresAt: null,
        isOwnLock: false,
      };
    }

    const expiresAt = new Date(data.expires_at as string);
    const isExpired = expiresAt < new Date();

    if (isExpired) {
      return {
        isLocked: false,
        lockedBy: null,
        userEmail: null,
        lockedAt: null,
        expiresAt: null,
        isOwnLock: false,
      };
    }

    return {
      isLocked: true,
      lockedBy: data.locked_by as string,
      userEmail: data.user_email as string | null,
      lockedAt: data.locked_at as string,
      expiresAt: data.expires_at as string,
      isOwnLock: data.locked_by === userId,
    };
  }

  /** Get the currently held lock vault ID. */
  getLockedVaultId(): string | null {
    return this.lockedVaultId;
  }

  /** Stop heartbeat and clean up (for app quit). */
  cleanup(): void {
    for (const id of [...this.heartbeats.keys()]) this.stopHeartbeat(id);
    this.lockedVaultId = null;
  }

  // ---------- Internal ----------

  private startHeartbeat(db: ConduitDb, vaultId: string, userId: string): void {
    this.stopHeartbeat(vaultId);

    const timer = setInterval(async () => {
      try {
        const newExpiry = new Date(Date.now() + LOCK_TTL_MS).toISOString();
        await db
          .from('vault_locks')
          .update({ expires_at: newExpiry })
          .eq('vault_id', vaultId)
          .eq('locked_by', userId);
      } catch (err) {
        console.warn('[vault-lock] Heartbeat failed:', err);
      }
    }, HEARTBEAT_INTERVAL_MS);

    timer.unref?.();
    this.heartbeats.set(vaultId, timer);
  }

  private stopHeartbeat(vaultId: string): void {
    const timer = this.heartbeats.get(vaultId);
    if (timer === undefined) return;
    clearInterval(timer);
    this.heartbeats.delete(vaultId);
  }

  private requireUserId(): string {
    const state = this.authService.getAuthState();
    if (!state.isAuthenticated || !state.user) {
      throw new Error('Not authenticated');
    }
    return state.user.id;
  }

  private getUserId(): string | null {
    const state = this.authService.getAuthState();
    return state.user?.id ?? null;
  }
}
