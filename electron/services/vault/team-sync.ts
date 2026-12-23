/**
 * Entry-level cloud sync service for team vaults.
 *
 * Subscribes to Appwrite Realtime for live updates and debounces
 * local mutations for upload. Handles offline queuing, conflict
 * detection (last-write-wins), and reconnection with exponential backoff.
 *
 * Upload path: local mutation → dirty set → debounce → encrypt → upsert
 * Download path: Realtime event → decrypt → upsert local SQLite → notify renderer
 */

import { BrowserWindow } from 'electron';
import type { ConduitDb } from '../backend/conduit-db.js';
import { asPostgresPayload, type RowChange, type Subscription, watchRows } from '../backend/realtime.js';
import { checkedBatches, KEY_CHANGED, staleKey } from './team-key-check.js';
import { encrypt, decrypt } from './crypto.js';
import { OfflineQueue, type QueuedMutation } from './offline-queue.js';
import type { ConduitVault, EntryType, VaultMutation } from './vault.js';
import { isLinkFailure } from './team-upload-failure.js';
import { changedRows, type LocalRefs, uploadOrder } from './team-upload-order.js';
import {
  marksSeen, markerOf, remoteRowAction, sameEntryContent, sameFolderContent,
  type RemoteRowAction, type RemoteRowFacts, type TeamEntryContent, type TeamFolderContent,
} from './team-remote-row.js';
import { SeenMarkers } from './team-seen-markers.js';
import { PendingChanges, type PendingKind } from './team-pending-store.js';
import type { AuthService } from '../auth/auth-service.js';

/** Debounce delay after last mutation before uploading (ms). */
const UPLOAD_DEBOUNCE_MS = 2_000;

/** Full reconciliation interval (ms). */
const RECONCILE_INTERVAL_MS = 5 * 60 * 1000;

/** Max reconnection backoff (ms). */
const MAX_BACKOFF_MS = 30_000;

export type TeamSyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'offline' | 'disconnected';

export interface TeamSyncState {
  status: TeamSyncStatus;
  lastSyncedAt: string | null;
  error: string | null;
  pendingChanges: number;
}

/**
 * Module-level set of entry IDs that failed to decrypt.
 * Persists across TeamSyncService instances (e.g. React StrictMode
 * double-invocation creates multiple instances) so each failing
 * entry is logged only once per app session.
 */
const decryptFailedEntries = new Set<string>();

/**
 * Entries ordered so every parent_entry_id and credential_id that is in the list comes before the
 * entry using it (both are local foreign keys).
 */
export function parentsFirst<T extends Record<string, unknown>>(entries: readonly T[]): T[] {
  const byId = new Map(entries.map((e) => [e.id as string, e]));
  const out: T[] = [];
  const placed = new Set<string>();
  const visit = (e: T, seen: Set<string>) => {
    const id = e.id as string;
    if (placed.has(id) || seen.has(id)) return;
    seen.add(id);
    for (const ref of [e.parent_entry_id, e.credential_id]) {
      const dep = typeof ref === 'string' ? byId.get(ref) : undefined;
      if (dep) visit(dep, seen);
    }
    placed.add(id);
    out.push(e);
  };
  for (const e of entries) visit(e, new Set());
  return out;
}

export class TeamSyncService {
  private authService: AuthService;
  private vault: ConduitVault | null = null;
  private vek: Buffer | null = null;
  private teamVaultId: string | null = null;
  private keyVersion = 1;
  private stale = false;
  private onKeyChanged?: () => void;
  private userId: string | null = null;

  private db: ConduitDb | null = null;
  private channel: Subscription | null = null;
  private subscribeAttempt = 0;
  private offlineQueue = new OfflineQueue();
  private dirtySet = new Set<string>();
  /** Keys of the upload batch now running, until each one's upload settles. */
  private inFlight = new Set<string>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private backoffMs = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private uploading = false;
  private reconciling = false;
  private applyingRemoteChange = false;
  private seen: SeenMarkers | null = null;
  private pending: PendingChanges | null = null;
  private destroyed = false;
  private lastSubscribeLogAt = 0;
  /** Tracks per-item upload backoff state. */
  private uploadBackoff = new Map<string, { failures: number; retryAfter: number }>();

  /** Backoff schedule in ms: 1min, 5min, 30min, 2hr, then cap at 2hr */
  private static readonly BACKOFF_SCHEDULE = [60_000, 300_000, 1_800_000, 7_200_000];

  private state: TeamSyncState = {
    status: 'disconnected',
    lastSyncedAt: null,
    error: null,
    pendingChanges: 0,
  };

  constructor(authService: AuthService) {
    this.authService = authService;
  }

  get needsReopen(): boolean {
    return this.stale;
  }

  /**
   * Start syncing for a team vault.
   *
   * @param skipInitialReconcile — If true, the caller drives the first reconciliation.
   */
  start(vault: ConduitVault, vek: Buffer, teamVaultId: string, skipInitialReconcile = false, keyVersion = 1, onKeyChanged?: () => void): void {
    this.vault = vault;
    this.seen = null;
    this.vek = Buffer.from(vek);
    this.teamVaultId = teamVaultId;
    this.keyVersion = keyVersion;
    this.stale = false;
    this.onKeyChanged = onKeyChanged;
    this.destroyed = false;

    const authState = this.authService.getAuthState();
    this.userId = authState.user?.id ?? null;
    this.db = this.authService.getDb();

    this.pending = new PendingChanges(vault.getDatabase().raw());
    for (const { type, id } of this.pending.list()) this.dirtySet.add(`${type}:${id}`);

    this.subscribe();
    this.startReconcileTimer();
    this.setState({ status: 'syncing', error: null, pendingChanges: this.dirtySet.size });
    if (skipInitialReconcile && this.dirtySet.size > 0) this.scheduleDebouncedUpload();

    if (!skipInitialReconcile) {
      // Initial full download
      this.reconcile().catch((err) => {
        console.error('[team-sync] Initial reconcile failed:', err);
      });
    }
  }

  /** Stop syncing and clean up. */
  stop(): void {
    this.pending = null;
    if (this.destroyed) return;
    this.disconnect();
    this.setState({ status: 'disconnected', pendingChanges: 0 });
  }

  /** A confirmed rotation stops the network immediately, even if the file is still open. */
  private disconnect(): void {
    this.destroyed = true;
    this.onKeyChanged = undefined;

    this.closeChannel();
    this.lastSubscribeLogAt = 0;

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.vek) {
      this.vek.fill(0);
      this.vek = null;
    }

    this.vault = null;
    this.seen = null;
    this.offlineQueue.clear();
    this.dirtySet.clear();
    this.uploadBackoff.clear();
    this.notifyRenderer('vault:sync-failures', { count: 0 });
  }

  /** Leave the pending change records in SQLite for the next open. Never retry with this key. */
  private keyChanged(reason = KEY_CHANGED): void {
    if (this.destroyed) return;
    const close = this.onKeyChanged;
    const pendingChanges = this.pending?.list().length ?? 0;
    this.stale = true;
    this.disconnect();
    this.setState({ status: 'error', error: reason, pendingChanges });
    close?.();
  }

  private async currentKey(): Promise<boolean> {
    const db = this.db;
    if (!db || !this.teamVaultId || this.destroyed) return false;
    const userId = this.userId;
    const vaultId = this.teamVaultId;
    // A team member may still see the vault row after losing access to its contents.
    const { data, error } = await db.from('team_vault_members')
      .select('user_id, team_vault_id, team_vaults(id, key_version)')
      .eq('team_vault_id', vaultId).eq('user_id', userId).maybeSingle();
    if (this.destroyed || db !== this.db || this.teamVaultId !== vaultId || this.userId !== userId) return false;
    if (error) throw error;
    if (!data || data.team_vaults === null || this.authService.getAuthState().user?.id !== userId) {
      this.keyChanged('Your access to this team vault changed. Reopen the vault to check membership.');
      return false;
    }
    const vault = data.team_vaults;
    if (!userId || data.user_id !== userId || data.team_vault_id !== vaultId || vault?.id !== vaultId || !Number.isSafeInteger(vault.key_version)) {
      throw new Error('Cannot verify team vault membership and key version.');
    }
    if (vault.key_version === this.keyVersion) return true;
    this.keyChanged();
    return false;
  }

  /** Handle a local vault mutation (called from the vault mutation callback). */
  onMutation(mutation: VaultMutation): void {
    if (!this.pending || this.applyingRemoteChange) return;
    const changed = changedRows(mutation);
    for (const { type, id } of changed) this.pending.add(type, id);
    // The user can still edit while a local rotation waits for the server's answer.
    // Keep those changes durable until the manager closes this instance or rekeys the file.
    if (this.stale) {
      this.setState({ pendingChanges: this.pending.list().length });
      return;
    }

    for (const { type, id } of changed) {
      const key = `${type}:${id}`;
      // A new change gets its own first attempt, whatever the server said to the last one.
      this.uploadBackoff.delete(key);
      if (this.offlineQueue.isOffline) {
        this.offlineQueue.enqueue({ entityType: type, action: mutation.action, entityId: id, timestamp: Date.now() });
      } else {
        this.dirtySet.add(key);
      }
    }
    if (this.offlineQueue.isOffline) {
      this.setState({ pendingChanges: this.offlineQueue.size });
    } else {
      this.scheduleDebouncedUpload();
    }
  }

  /** Get current sync state. */
  getState(): TeamSyncState {
    return { ...this.state };
  }

  /** Force a full reconciliation now. */
  async syncNow(): Promise<void> {
    await this.reconcile();
  }

  /**
   * Force-upload ALL local entries and folders to the cloud.
   *
   * Key rotation uses a separate guarded transaction and must never call this path.
   * Unlike reconcile() (download path), this reads all local data and
   * upserts it to the cloud encrypted with the current VEK.
   */
  async forceUploadAll(): Promise<void> {
    if (!this.vault || !this.vek || !this.db || !this.teamVaultId) {
      throw new Error('Cannot force upload: sync service is not initialized');
    }
    if (this.reconciling) {
      throw new Error('Cannot force upload: reconcile is in progress');
    }
    this.uploading = true;
    this.setState({ status: 'syncing' });

    try {
      // Upload all folders
      const folders = this.vault.listFolders();
      for (const folder of folders) {
        await this.uploadFolder(folder.id);
        if (this.destroyed) throw new Error('Team sync stopped during upload.');
      }

      // Upload all entries
      const entries = this.vault.listEntries();
      for (const entry of entries) {
        await this.uploadEntry(entry.id);
        if (this.destroyed) throw new Error('Team sync stopped during upload.');
      }

      // Upload all password history
      const db = this.vault.getDatabase();
      const historyRows = db.listAllPasswordHistory();
      for (const row of historyRows) {
        await this.uploadPasswordHistory(row.id);
        if (this.destroyed) throw new Error('Team sync stopped during upload.');
      }

      this.setState({
        status: 'synced',
        lastSyncedAt: new Date().toISOString(),
        error: null,
        pendingChanges: 0,
      });

      console.log(`[team-sync] Force-uploaded ${entries.length} entries, ${folders.length} folders`);
    } catch (err) {
      if (staleKey(err)) this.keyChanged();
      if (this.destroyed) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[team-sync] Force upload error:', msg);
      this.setState({ status: 'error', error: msg });
      throw err;
    } finally {
      this.uploading = false;
    }
  }

  // ---------- Upload path ----------

  private scheduleDebouncedUpload(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.flushDirtySet().catch((err) => {
        console.error('[team-sync] Upload failed:', err);
      });
    }, UPLOAD_DEBOUNCE_MS);
  }

  private async flushDirtySet(): Promise<void> {
    if (this.uploading || this.reconciling || this.destroyed || !this.vault || !this.vek || !this.db) return;
    this.uploading = true;
    this.setState({ status: 'syncing' });

    try {
      const items = uploadOrder(Array.from(this.dirtySet), this.localRefs());
      this.dirtySet.clear();
      for (const key of items) this.inFlight.add(key);

      let hadError = false;
      for (const [index, key] of items.entries()) {
        // Skip items that are in backoff
        const backoff = this.uploadBackoff.get(key);
        if (backoff && Date.now() < backoff.retryAfter) {
          // Re-add to dirty set so it gets picked up on next flush
          this.dirtySet.add(key);
          this.inFlight.delete(key);
          hadError = true;
          continue;
        }

        const [type, id] = key.split(':');
        try {
          if (type === 'entry') {
            await this.uploadEntry(id);
          } else if (type === 'folder') {
            await this.uploadFolder(id);
          } else if (type === 'password_history') {
            await this.uploadPasswordHistory(id);
          }
          if (this.destroyed) return;
          // Clear backoff on success
          this.uploadBackoff.delete(key);
          if (!this.dirtySet.has(key) && !this.offlineQueue.has(type as PendingKind, id)) this.pending?.remove(type as PendingKind, id);
        } catch (err) {
          if (staleKey(err)) this.keyChanged();
          if (this.destroyed) return;
          if (isLinkFailure(err)) {
            // Not this item's fault: it and every item after it wait for the link.
            for (const unsent of items.slice(index)) this.queueWhileOffline(unsent);
            this.goOffline();
            break;
          }
          hadError = true;
          const prev = this.uploadBackoff.get(key);
          const failures = (prev?.failures ?? 0) + 1;
          const scheduleIdx = Math.min(failures - 1, TeamSyncService.BACKOFF_SCHEDULE.length - 1);
          const delay = TeamSyncService.BACKOFF_SCHEDULE[scheduleIdx];
          this.uploadBackoff.set(key, { failures, retryAfter: Date.now() + delay });

          const msg = errorText(err);
          const delayLabel = delay < 60_000 ? `${delay / 1000}s`
            : delay < 3_600_000 ? `${delay / 60_000}m`
            : `${delay / 3_600_000}h`;

          if (failures <= 3) {
            console.warn(`[team-sync] Upload failed for ${key} (attempt ${failures}, retry in ${delayLabel}):`, msg);
          } else if (failures === 4) {
            console.warn(`[team-sync] Upload for ${key} entering long backoff (retry every ${delayLabel}):`, msg);
          }

          // Re-add to dirty set so reconcile/flush can retry later
          this.dirtySet.add(key);
        } finally {
          this.inFlight.delete(key);
        }
      }

      // Emit sync failure count to renderer
      const backedOffCount = Array.from(this.uploadBackoff.values()).filter(b => b.retryAfter > Date.now()).length;
      this.notifyRenderer('vault:sync-failures', { count: backedOffCount });

      if (!this.offlineQueue.isOffline) {
        this.setState({
          status: hadError ? 'error' : 'synced',
          lastSyncedAt: new Date().toISOString(),
          error: hadError ? 'Some items failed to upload' : null,
        });
      }
    } catch (err) {
      const msg = errorText(err);
      console.error('[team-sync] Upload error:', msg);
      this.setState({ status: 'error', error: msg });
    } finally {
      this.inFlight.clear();
      this.uploading = false;
    }
    // Changes made while this batch was going up.
    if (!this.destroyed) this.uploadWaiting();
  }

  private async uploadEntry(entryId: string): Promise<void> {
    if (!this.vault || !this.vek || !this.db || !this.teamVaultId) return;

    let entry;
    try {
      entry = this.vault.getEntry(entryId);
    } catch (err) {
      // Only a row that is gone is a delete; a locked vault is not.
      if (!isNotFound(err)) throw err;
      await this.softDelete('vault_entries', entryId);
      return;
    }

    // Encrypt sensitive fields with VEK
    const passwordEncrypted = entry.password
      ? encrypt(Buffer.from(entry.password, 'utf-8'), this.vek).toString('base64')
      : null;
    const privateKeyEncrypted = entry.private_key
      ? encrypt(Buffer.from(entry.private_key, 'utf-8'), this.vek).toString('base64')
      : null;
    const totpSecretEncrypted = entry.totp_secret
      ? encrypt(Buffer.from(entry.totp_secret, 'utf-8'), this.vek).toString('base64')
      : null;
    const configEncrypted = Object.keys(entry.config).length > 0
      ? encrypt(Buffer.from(JSON.stringify(entry.config), 'utf-8'), this.vek).toString('base64')
      : null;
    const tagsEncrypted = entry.tags.length > 0
      ? encrypt(Buffer.from(JSON.stringify(entry.tags), 'utf-8'), this.vek).toString('base64')
      : null;

    // Use the versioned upsert RPC for optimistic concurrency
    const { data, error } = await this.db.rpc('upsert_vault_entry_versioned', {
      p_id: entry.id,
      p_vault_id: this.teamVaultId,
      p_key_version: this.keyVersion,
      p_name: entry.name,
      p_entry_type: entry.entry_type,
      p_folder_id: entry.folder_id,
      p_parent_entry_id: entry.parent_entry_id,
      p_sort_order: entry.sort_order,
      p_host: entry.host,
      p_port: entry.port,
      p_username: entry.username,
      p_domain: entry.domain,
      p_icon: entry.icon,
      p_color: entry.color,
      p_notes: entry.notes,
      p_password_encrypted: passwordEncrypted,
      p_private_key_encrypted: privateKeyEncrypted,
      p_config_encrypted: configEncrypted,
      p_tags_encrypted: tagsEncrypted,
      p_is_favorite: entry.is_favorite,
      p_totp_secret_encrypted: totpSecretEncrypted,
      p_expected_version: 0, // For new entries, any version works; for existing, we accept last-write-wins
      p_updated_by: this.userId,
      p_credential_type: entry.credential_type ?? null,
      p_credential_id: entry.credential_id ?? null,
    });

    if (error) {
      console.error('[team-sync] Failed to upload entry:', error.message);
      throw error;
    }

    // Check if there was a conflict (version mismatch)
    if (data && Array.isArray(data) && data.length > 0 && !data[0].success) {
      this.notifyRenderer('vault:sync-conflict', {
        entityType: 'entry',
        entityId: entry.id,
        entityName: entry.name,
      });
    }
  }

  private async uploadFolder(folderId: string): Promise<void> {
    if (!this.vault || !this.db || !this.teamVaultId) return;

    const folders = this.vault.listFolders();
    const folder = folders.find(f => f.id === folderId);

    if (!folder) {
      // Folder was deleted — soft-delete in cloud
      await this.softDelete('vault_folders', folderId);
      return;
    }

    const { error } = await this.db
      .from('vault_folders')
      .upsert({
        id: folder.id,
        vault_id: this.teamVaultId,
        name: folder.name,
        parent_id: folder.parent_id,
        sort_order: folder.sort_order,
        icon: folder.icon,
        color: folder.color,
        updated_by: this.userId,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'id' });
    if (error) throw error;
  }

  private async uploadPasswordHistory(historyId: string): Promise<void> {
    if (!this.vault || !this.vek || !this.db || !this.teamVaultId) return;

    // Undefined for a missing row; it throws only when it cannot read (a locked vault).
    const historyEntry = this.vault.getPasswordHistoryEntry(historyId);
    if (!historyEntry) {
      await this.softDelete('vault_password_history', historyId);
      return;
    }

    const passwordEncrypted = historyEntry.password
      ? encrypt(Buffer.from(historyEntry.password, 'utf-8'), this.vek).toString('base64')
      : null;

    const { error } = await this.db
      .from('vault_password_history')
      .keyVersion(this.keyVersion)
      .upsert({
        id: historyEntry.id,
        vault_id: this.teamVaultId,
        entry_id: historyEntry.entry_id,
        username: historyEntry.username,
        password_encrypted: passwordEncrypted,
        changed_at: historyEntry.changed_at,
        changed_by: this.userId,
      }, { onConflict: 'id' });

    if (error) {
      console.error('[team-sync] Failed to upload password history:', error.message);
      throw error;
    }
  }

  private async softDelete(table: 'vault_entries' | 'vault_folders' | 'vault_password_history', id: string): Promise<void> {
    const db = this.db!;
    const vaultId = this.teamVaultId!;
    const actor = table === 'vault_password_history' ? {} : { updated_by: this.userId };
    const query = db.from<Array<{ id: string }>>(table);
    if (table !== 'vault_folders') query.keyVersion(this.keyVersion);
    const { data, error } = await query
      .update({ deleted_at: new Date().toISOString(), ...actor })
      .eq('id', id).eq('vault_id', vaultId).select('id');
    if (error) throw error;
    if (data?.some((row) => row.id === id)) return;

    // The server filters out read-only rows. Zero matches is also normal if the row
    // was created and deleted offline, so check for a surviving row before reporting failure.
    const live = await db.from<Array<{ id: string }>>(table).select('id').eq('id', id).eq('vault_id', vaultId).is('deleted_at', null);
    if (live.error) throw live.error;
    if (live.data?.length) throw new Error('The team vault did not allow this delete.');
  }

  // ---------- Download path (Realtime) ----------

  /** A change the server refused does not hold back the server's copy. */
  private hasPendingLocalChange(type: QueuedMutation['entityType'], id: string): boolean {
    const key = `${type}:${id}`;
    if (this.uploadBackoff.has(key)) return false;
    return this.dirtySet.has(key) || this.inFlight.has(key) || this.offlineQueue.has(type, id);
  }

  /** The server's copy replaced a local change it had refused: stop retrying that change. */
  private dropRefused(key: string): void {
    if (!this.uploadBackoff.delete(key)) return;
    this.dirtySet.delete(key);
    const sep = key.indexOf(':');
    this.pending?.remove(key.slice(0, sep) as PendingKind, key.slice(sep + 1));
  }

  /** Schedules an upload when a change is waiting that is not backing off. */
  private uploadWaiting(): void {
    const now = Date.now();
    const ready = [...this.dirtySet].some((key) => (this.uploadBackoff.get(key)?.retryAfter ?? 0) <= now);
    if (ready && !this.offlineQueue.isOffline) this.scheduleDebouncedUpload();
  }

  private seenMarkers(): SeenMarkers {
    if (!this.seen) this.seen = new SeenMarkers(this.vault!.getDatabase().raw());
    return this.seen;
  }

  private closeChannel(): void {
    this.subscribeAttempt++;
    const channel = this.channel;
    this.channel = null;
    channel?.close().catch(() => undefined);
  }

  private subscribe(): void {
    const realtime = this.authService.getRealtimeOptions();
    if (!realtime || !this.teamVaultId) return;

    const vaultId = this.teamVaultId;
    const attempt = ++this.subscribeAttempt;
    const handlers: Record<string, (payload: Record<string, unknown>) => Promise<void>> = {
      vault_entries: (p) => this.handleEntryChange(p),
      vault_folders: (p) => this.handleFolderChange(p),
      vault_password_history: (p) => this.handlePasswordHistoryChange(p),
    };

    const active = () => !this.destroyed && this.subscribeAttempt === attempt;
    const receive = checkedBatches<RowChange>(
      async () => active() && await this.currentKey(),
      (change) => {
        if (!active()) return;
        const payload = asPostgresPayload(change);
        handlers[change.table]!(payload).catch((err) => {
          if (change.table === 'vault_entries') {
            const entryId = payload.new.id as string | undefined;
            if (entryId && decryptFailedEntries.has(entryId)) return;
            if (entryId) decryptFailedEntries.add(entryId);
            console.warn('[team-sync] Failed to handle entry change:', err);
          } else {
            console.warn(`[team-sync] Failed to handle ${change.table} change:`, err);
          }
        });
      },
      (err) => {
        if (!active()) return;
        if (isLinkFailure(err)) this.goOffline();
        else this.setState({ status: 'error', error: errorText(err) });
      },
    );

    watchRows(
      realtime,
      Object.keys(handlers),
      { column: 'vault_id', value: vaultId },
      (change) => {
        // Rows of another team vault open beside this one never reach this vault's file.
        const payload = asPostgresPayload(change);
        if (change.row.vault_id !== vaultId || (change.kind !== 'DELETE' && payload.new.vault_id !== vaultId)) {
          console.warn('[team-sync] Dropped a Realtime row that is not of this vault', { table: change.table, id: change.row.id });
          return;
        }
        receive(change);
      },
      (status) => {
        if (status === 'open') {
          this.backoffMs = 1000;
          const now = Date.now();
          if (now - this.lastSubscribeLogAt > 60_000) {
            this.lastSubscribeLogAt = now;
            console.log('[team-sync] Subscribed to Realtime for vault:', vaultId);
          }
        }
      },
    ).then(
      (sub) => {
        if (attempt !== this.subscribeAttempt || this.destroyed) {
          sub.close().catch(() => undefined);
          return;
        }
        this.channel = sub;
      },
      (err) => {
        console.warn('[team-sync] Realtime subscribe failed:', err instanceof Error ? err.message : err);
        if (!this.destroyed && attempt === this.subscribeAttempt) this.scheduleReconnect();
      },
    );
  }

  private async handleEntryChange(payload: Record<string, unknown>): Promise<void> {
    if (!this.vault || !this.vek) return;
    const record = (payload as { new?: Record<string, unknown> }).new;
    if (!record) return;
    // Realtime rows arrive in the server's order: no marker check.
    const action = this.applyEntryRow(record, null);
    if (action === 'skip') return;
    const eventType = (payload as { eventType?: string }).eventType;
    this.notifyRenderer('vault:entry-changed', {
      id: record.id,
      action: action === 'delete' ? 'delete' : eventType === 'INSERT' ? 'create' : 'update',
    });
  }

  private async handleFolderChange(payload: Record<string, unknown>): Promise<void> {
    if (!this.vault) return;
    const record = (payload as { new?: Record<string, unknown> }).new;
    if (!record) return;
    let action: RemoteRowAction;
    try {
      action = this.applyFolderRow(record, null);
    } catch (err) {
      console.error('[team-sync] Failed to apply folder change locally:', err);
      return;
    }
    if (action === 'skip') return;
    const eventType = (payload as { eventType?: string }).eventType;
    this.notifyRenderer('vault:folder-changed', {
      id: record.id,
      action: action === 'delete' ? 'delete' : eventType === 'INSERT' ? 'create' : 'update',
    });
  }

  private async handlePasswordHistoryChange(payload: Record<string, unknown>): Promise<void> {
    if (!this.vault || !this.vek) return;
    const record = (payload as { new?: Record<string, unknown> }).new;
    if (!record) return;
    try {
      this.applyHistoryRow(record);
    } catch (err) {
      console.error('[team-sync] Failed to apply password history locally:', err);
    }
  }

  /** Applies one server entry row by the shared rule; `seenMarker` null means arrival order. */
  private applyEntryRow(record: Record<string, unknown>, seenMarker: string | null): RemoteRowAction {
    const id = record.id as string;
    const cloud = record.deleted_at ? null : this.decodeCloudEntry(record);
    const local = this.localEntryContent(id);
    const facts: RemoteRowFacts = {
      pendingLocalChange: this.hasPendingLocalChange('entry', id),
      existsLocally: local !== null,
      cloudDeleted: cloud === null,
      sameAsLocal: local !== null && cloud !== null && sameEntryContent(local, cloud),
      cloudMarker: markerOf(record),
      seenMarker,
    };
    const action = remoteRowAction(facts);
    let heldWhole = true;
    if (action === 'delete') {
      this.asRemote(() => this.vault!.deleteEntry(id));
      this.seenMarkers().drop('entry', id);
    } else if (action !== 'skip') {
      heldWhole = this.writeCloudEntry(record, cloud!, action);
    }
    if (heldWhole && marksSeen(facts, action)) this.seenMarkers().set('entry', id, record.updated_at);
    if (action !== 'skip') this.dropRefused(`entry:${id}`);
    return action;
  }

  private applyFolderRow(record: Record<string, unknown>, seenMarker: string | null): RemoteRowAction {
    const vault = this.vault!;
    const id = record.id as string;
    const cloud: TeamFolderContent | null = record.deleted_at ? null : {
      name: record.name as string,
      parent_id: (record.parent_id as string) ?? null,
      sort_order: (record.sort_order as number) ?? 0,
      icon: (record.icon as string) ?? null,
      color: (record.color as string) ?? null,
    };
    const local = vault.listFolders().find((f) => f.id === id);
    const facts: RemoteRowFacts = {
      pendingLocalChange: this.hasPendingLocalChange('folder', id),
      existsLocally: local !== undefined,
      cloudDeleted: cloud === null,
      sameAsLocal: local !== undefined && cloud !== null && sameFolderContent(local, cloud),
      cloudMarker: markerOf(record),
      seenMarker,
    };
    const action = remoteRowAction(facts);
    if (action === 'delete') {
      // Each removed row has its own tombstone. Delete only this folder, letting SQLite
      // move live children to the root, including credentials still waiting to upload.
      this.asRemote(() => vault.getDatabase().deleteFolder(id));
      this.seenMarkers().drop('folder', id);
    } else if (action === 'update') {
      this.asRemote(() => vault.updateFolder(id, cloud!));
    } else if (action === 'insert') {
      this.asRemote(() => vault.getDatabase().insertFolder({
        id,
        ...cloud!,
        created_at: (record.created_at as string) ?? new Date().toISOString(),
        updated_at: (record.updated_at as string) ?? new Date().toISOString(),
      }));
    }
    if (marksSeen(facts, action)) this.seenMarkers().set('folder', id, record.updated_at);
    if (action !== 'skip') this.dropRefused(`folder:${id}`);
    return action;
  }

  /** History rows never change once written: present locally means the same. */
  private applyHistoryRow(record: Record<string, unknown>): RemoteRowAction {
    const vault = this.vault!;
    const id = record.id as string;
    const exists = vault.getPasswordHistoryEntry(id) !== undefined;
    const action = remoteRowAction({
      pendingLocalChange: this.hasPendingLocalChange('password_history', id),
      existsLocally: exists,
      cloudDeleted: Boolean(record.deleted_at),
      sameAsLocal: exists,
      cloudMarker: null,
      seenMarker: null,
    });
    if (action === 'delete') {
      this.asRemote(() => vault.deletePasswordHistory(id));
    } else if (action === 'insert') {
      const password = record.password_encrypted
        ? decrypt(Buffer.from(record.password_encrypted as string, 'base64'), this.vek!).toString('utf-8')
        : null;
      const key = vault.getEncryptionKey();
      this.asRemote(() => vault.getDatabase().insertPasswordHistory({
        id,
        entry_id: record.entry_id as string,
        username: (record.username as string) ?? null,
        password_encrypted: password ? encrypt(Buffer.from(password, 'utf-8'), key) : null,
        changed_at: (record.changed_at as string) ?? new Date().toISOString(),
        changed_by: (record.changed_by as string) ?? null,
      }));
    }
    if (action !== 'skip') this.dropRefused(`password_history:${id}`);
    return action;
  }

  /** Runs a local write made for a server row, so it does not count as a local change to upload. */
  private asRemote<T>(write: () => T): T {
    this.applyingRemoteChange = true;
    try {
      return write();
    } finally {
      this.applyingRemoteChange = false;
    }
  }

  // ---------- Reconciliation ----------

  private startReconcileTimer(): void {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
    }
    this.reconcileTimer = setInterval(() => {
      this.reconcile().catch((err) => {
        console.error('[team-sync] Periodic reconcile failed:', err);
      });
    }, RECONCILE_INTERVAL_MS);
    if (this.reconcileTimer.unref) {
      this.reconcileTimer.unref();
    }
  }

  /** Full reconciliation: download all cloud entries and merge. */
  private async reconcile(): Promise<void> {
    if (this.reconciling || this.uploading || !this.vault || !this.vek || !this.db || !this.teamVaultId) return;
    this.reconciling = true;
    this.setState({ status: 'syncing' });

    try {
      // Download all cloud entries
      const { data: cloudEntries, error: entriesError } = await this.db
        .from('vault_entries')
        .select('*')
        .eq('vault_id', this.teamVaultId)
        .is('deleted_at', null);

      if (entriesError) throw entriesError;

      // Download all cloud folders
      const { data: cloudFolders, error: foldersError } = await this.db
        .from('vault_folders')
        .select('*')
        .eq('vault_id', this.teamVaultId)
        .is('deleted_at', null);

      if (foldersError) throw foldersError;

      const deleted = await this.fetchDeletedIds();

      // Fetch the complete snapshot before checking the active key.
      const { data: cloudHistory, error: historyError } = await this.db
        .from('vault_password_history')
        .select('*')
        .eq('vault_id', this.teamVaultId)
        .is('deleted_at', null);

      if (historyError) {
        console.warn('[team-sync] Failed to download password history:', historyError.message);
      }

      // Check after all reads. A rotation during any of them invalidates the entire snapshot.
      if (this.destroyed || !this.vault || !(await this.currentKey())) return;
      const seen = this.seenMarkers();

      // A child may still be live after a partial delete (for example, a read-only
      // subfolder). A fresh cache has no local parent for SQLite to detach it from.
      const atRootIfRemoved = (row: Record<string, unknown>, key: 'parent_id' | 'folder_id') => {
        const parent = row[key];
        return typeof parent === 'string' && deleted?.folders.has(parent) ? { ...row, [key]: null } : row;
      };

      // Folders first (entries may reference them)
      for (const cf of (cloudFolders ?? []) as Record<string, unknown>[]) {
        if (this.destroyed || !this.vault) break;
        try {
          this.applyFolderRow(atRootIfRemoved(cf, 'parent_id'), seen.get('folder', cf.id as string));
        } catch (err) {
          console.error('[team-sync] Reconcile folder error:', cf.id, err);
        }
      }

      // Merge entries, parents before the entries that point at them (the local parent_entry_id is a foreign key).
      for (const ce of parentsFirst<Record<string, unknown>>(cloudEntries ?? [])) {
        if (this.destroyed || !this.vault) break;
        const id = ce.id as string;
        try {
          this.applyEntryRow(atRootIfRemoved(ce, 'folder_id'), seen.get('entry', id));
        } catch (err) {
          // Log each failing entry only once per app session
          if (!decryptFailedEntries.has(id)) {
            decryptFailedEntries.add(id);
            const isSqlite = err instanceof Error && err.message.includes('SQLITE');
            const label = isSqlite ? 'schema error' : 'decrypt failure (stale VEK?)';
            console.warn(`[team-sync] Skipping entry ${id} — ${label}:`, err);
          }
        }
      }

      // A fresh cache needs the parent entries before their password history.
      for (const ch of (cloudHistory ?? []) as Record<string, unknown>[]) {
        if (this.destroyed || !this.vault) break;
        try {
          this.applyHistoryRow(ch);
        } catch (err) {
          console.warn('[team-sync] Reconcile password history error:', ch.id, err);
        }
      }

      // Rows deleted on the server go here too (Realtime may have missed them).
      if (deleted && this.vault && !this.destroyed) {
        this.applyDeletes(deleted);
      }

      // Upload local-only entries/folders that are missing from cloud.
      // This handles entries created locally while offline or cleaned up from cloud.
      // Without the list of rows deleted in cloud this is skipped, so nothing deleted comes back.
      if (deleted && this.vault && !this.destroyed) {
        const cloudEntryIds = new Set((cloudEntries ?? []).map((ce: Record<string, unknown>) => ce.id as string));
        const cloudFolderIds = new Set((cloudFolders ?? []).map((cf: Record<string, unknown>) => cf.id as string));
        const localFolders = this.vault.listFolders();
        for (const lf of localFolders) {
          const key = `folder:${lf.id}`;
          const backoff = this.uploadBackoff.get(key);
          const inBackoff = backoff != null && Date.now() < backoff.retryAfter;
          if (!cloudFolderIds.has(lf.id) && !deleted.folders.has(lf.id) && !inBackoff) {
            this.dirtySet.add(key);
          }
        }

        const localEntries = this.vault.listEntries();
        for (const le of localEntries) {
          const key = `entry:${le.id}`;
          const backoff = this.uploadBackoff.get(key);
          const inBackoff = backoff != null && Date.now() < backoff.retryAfter;
          if (!cloudEntryIds.has(le.id) && !deleted.entries.has(le.id) && !inBackoff) {
            this.dirtySet.add(key);
          }
        }

        if (this.dirtySet.size > 0) {
          console.log(`[team-sync] Uploading ${this.dirtySet.size} local-only items to cloud:`, Array.from(this.dirtySet));
          this.scheduleDebouncedUpload();
        }
      }

      // The server answered: changes made meanwhile go up now.
      this.offlineQueue.setOffline(false);
      if (this.offlineQueue.size > 0) {
        const pending = this.offlineQueue.drain();
        for (const m of pending) {
          const key = `${m.entityType}:${m.entityId}`;
          this.dirtySet.add(key);
        }
        if (this.dirtySet.size > 0) {
          this.scheduleDebouncedUpload();
        }
      }

      // Emit sync failure count after reconcile
      const backedOffCount = Array.from(this.uploadBackoff.values()).filter(b => b.retryAfter > Date.now()).length;
      this.notifyRenderer('vault:sync-failures', { count: backedOffCount });

      this.setState({
        status: 'synced',
        lastSyncedAt: new Date().toISOString(),
        error: null,
        pendingChanges: 0,
      });

      this.notifyRenderer('vault:entries-refreshed', {});
    } catch (err) {
      if (this.destroyed) return;
      const msg = errorText(err);
      console.error('[team-sync] Reconcile error:', msg);
      this.setState({ status: 'error', error: msg });

      if (isLinkFailure(err)) {
        this.goOffline();
      }
    } finally {
      this.reconciling = false;
    }
    // A flush skipped while the reconcile ran, or changes it found to send.
    if (!this.destroyed && this.vault) this.uploadWaiting();
  }

  /** Ids of rows soft-deleted on the server, or null when any list could not be read. */
  private async fetchDeletedIds(): Promise<{ entries: Set<string>; folders: Set<string>; history: Set<string> } | null> {
    const ids = async (table: string): Promise<Set<string> | null> => {
      const { data, error } = await this.db!
        .from(table)
        .select('id')
        .eq('vault_id', this.teamVaultId!)
        .not('deleted_at', 'is', null);
      if (error || !data) return null;
      return new Set((data as Record<string, unknown>[]).map((r) => r.id as string));
    };
    const [entries, folders, history] = [await ids('vault_entries'), await ids('vault_folders'), await ids('vault_password_history')];
    return entries && folders && history ? { entries, folders, history } : null;
  }

  private applyDeletes(deleted: { entries: Set<string>; folders: Set<string>; history: Set<string> }): void {
    const vault = this.vault!;
    const gone = { deleted_at: 'deleted' };
    for (const e of vault.listEntries()) {
      if (!deleted.entries.has(e.id)) continue;
      try {
        this.applyEntryRow({ id: e.id, ...gone }, null);
      } catch (err) {
        console.warn('[team-sync] Reconcile entry delete error:', e.id, err);
      }
    }
    for (const h of vault.getDatabase().listAllPasswordHistory()) {
      if (!deleted.history.has(h.id)) continue;
      try {
        this.applyHistoryRow({ id: h.id, ...gone });
      } catch (err) {
        console.warn('[team-sync] Reconcile password history delete error:', h.id, err);
      }
    }
    for (const f of vault.listFolders()) {
      if (!deleted.folders.has(f.id)) continue;
      try {
        this.applyFolderRow({ id: f.id, ...gone }, null);
      } catch (err) {
        console.warn('[team-sync] Reconcile folder delete error:', f.id, err);
      }
    }
  }

  private decodeCloudEntry(row: Record<string, unknown>): TeamEntryContent {
    const vek = this.vek!;
    const open = (field: unknown): string | null =>
      field ? decrypt(Buffer.from(field as string, 'base64'), vek).toString('utf-8') : null;
    const config = open(row.config_encrypted);
    const tags = open(row.tags_encrypted);
    return {
      name: row.name as string,
      entry_type: row.entry_type as string,
      folder_id: (row.folder_id as string) ?? null,
      parent_entry_id: (row.parent_entry_id as string) ?? null,
      sort_order: (row.sort_order as number) ?? 0,
      host: (row.host as string) ?? null,
      port: (row.port as number) ?? null,
      username: (row.username as string) ?? null,
      domain: (row.domain as string) ?? null,
      icon: (row.icon as string) ?? null,
      color: (row.color as string) ?? null,
      notes: (row.notes as string) ?? null,
      password: open(row.password_encrypted),
      private_key: open(row.private_key_encrypted),
      totp_secret: open(row.totp_secret_encrypted),
      config: config === null ? {} : JSON.parse(config),
      tags: tags === null ? [] : JSON.parse(tags),
      is_favorite: Boolean(row.is_favorite),
      credential_id: (row.credential_id as string) ?? null,
      credential_type: (row.credential_type as string) ?? null,
    };
  }

  private localEntryContent(id: string): TeamEntryContent | null {
    let e;
    try {
      e = this.vault!.getEntry(id);
    } catch {
      return null;
    }
    return {
      name: e.name, entry_type: e.entry_type, folder_id: e.folder_id, parent_entry_id: e.parent_entry_id,
      sort_order: e.sort_order, host: e.host, port: e.port, username: e.username, domain: e.domain,
      icon: e.icon, color: e.color, notes: e.notes, password: e.password, private_key: e.private_key,
      totp_secret: e.totp_secret, config: e.config, tags: e.tags, is_favorite: e.is_favorite,
      credential_id: e.credential_id, credential_type: e.credential_type,
    };
  }

  /**
   * Writes a cloud row into the local vault without it counting as a local change to upload.
   * Returns false when the local copy could not hold all of it: a linked credential that is not
   * here yet is left out (the local link is a foreign key) and taken at a later pass.
   */
  private writeCloudEntry(row: Record<string, unknown>, cloud: TeamEntryContent, action: 'insert' | 'update'): boolean {
    const vault = this.vault!;
    const linkHere = cloud.credential_id !== null && this.localEntryExists(cloud.credential_id);
    const c = { ...cloud, credential_id: linkHere ? cloud.credential_id : null };
    this.asRemote(() => {
      if (action === 'update') {
        vault.updateEntry(row.id as string, { ...c, entry_type: c.entry_type as EntryType });
        return;
      }
      // createEntry would pick a new id; the cloud id must be kept.
      const key = vault.getEncryptionKey();
      const seal = (text: string | null) => (text ? encrypt(Buffer.from(text, 'utf-8'), key) : null);
      vault.getDatabase().insertEntry({
        id: row.id as string,
        name: c.name,
        entry_type: c.entry_type,
        folder_id: c.folder_id,
        parent_entry_id: c.parent_entry_id,
        sort_order: c.sort_order,
        host: c.host,
        port: c.port,
        credential_id: c.credential_id,
        username: c.username,
        password_encrypted: seal(c.password),
        domain: c.domain,
        private_key_encrypted: seal(c.private_key),
        totp_secret_encrypted: seal(c.totp_secret),
        icon: c.icon,
        color: c.color,
        config: JSON.stringify(c.config),
        tags: JSON.stringify(c.tags),
        is_favorite: c.is_favorite ? 1 : 0,
        notes: c.notes,
        credential_type: c.credential_type,
        created_at: (row.created_at as string) ?? new Date().toISOString(),
        updated_at: (row.updated_at as string) ?? new Date().toISOString(),
      });
    });
    return c.credential_id === cloud.credential_id;
  }

  private localRefs(): LocalRefs {
    const vault = this.vault!;
    const folders = new Map(vault.listFolders().map((f) => [f.id, f.parent_id]));
    const entries = new Map(vault.listEntries().map((e) => [e.id, [e.parent_entry_id, e.credential_id] as const]));
    return {
      folderParent: (id) => folders.get(id) ?? null,
      entryRefs: (id) => entries.get(id) ?? [],
    };
  }

  private localEntryExists(id: string): boolean {
    try {
      this.vault!.getEntryMeta(id);
      return true;
    } catch {
      return false;
    }
  }

  // ---------- Offline / Reconnect ----------

  private queueWhileOffline(key: string): void {
    const sep = key.indexOf(':');
    this.offlineQueue.enqueue({
      entityType: key.slice(0, sep) as QueuedMutation['entityType'],
      action: 'update',
      entityId: key.slice(sep + 1),
      timestamp: Date.now(),
    });
    this.setState({ pendingChanges: this.offlineQueue.size });
  }

  private goOffline(): void {
    this.offlineQueue.setOffline(true);
    this.setState({ status: 'offline' });
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer) return;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.attemptReconnect();
    }, this.backoffMs);

    // Exponential backoff
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
  }

  private attemptReconnect(): void {
    if (this.destroyed) return;

    // Re-subscribe to Realtime
    this.closeChannel();
    this.subscribe();

    // Attempt reconciliation
    this.reconcile().catch(() => {
      // Will retry via backoff
    });
  }

  // ---------- Helpers ----------

  private setState(partial: Partial<TeamSyncState>): void {
    this.state = { ...this.state, ...partial };
    this.notifyRenderer('vault:sync-state-changed', this.state);
  }

  private notifyRenderer(channel: string, data: unknown): void {
    const windows = BrowserWindow.getAllWindows();
    for (const win of windows) {
      try {
        win.webContents.send(channel, data);
      } catch {
        // Window may be destroyed
      }
    }
  }
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
}

function isNotFound(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith('Entry not found');
}
