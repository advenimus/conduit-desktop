/**
 * Cloud vault sync service.
 *
 * Orchestrates debounced upload of the encrypted vault to cloud storage,
 * download for restore, versioned backup snapshots, and state broadcasting
 * to the renderer.
 */

import { packVaultForCloud, decryptFromCloud } from './cloud-crypto.js';
import { readBackupBytes, type BackupSource, type SnapshotWriter } from './backup-snapshot.js';
import { inTurn } from '../in-turn.js';
import { cloudBackupPlanAllows, CLOUD_BACKUP_PLAN_MESSAGE } from './cloud-backup-plan.js';
import { snapshotFileName } from './cloud-backup-name.js';
import { readCloudManifest, writeManifestEntry, type CloudManifest } from './cloud-manifest.js';
import {
  countPruneTargets,
  isPolicyRefusal,
  MAX_CLOUD_BACKUP_VAULTS_FEATURE,
  MAX_CLOUD_BACKUPS_FEATURE,
  noticeMessage,
  tierLimit,
  type CloudBackupNotice,
} from './cloud-backup-limits.js';
import { AppState } from '../state.js';
import type { AuthService } from '../auth/auth-service.js';
import { readSettings } from '../../ipc/settings.js';

/** Debounce delay after last mutation before uploading (ms). */
const DEBOUNCE_MS = 5_000;

/** Cloud storage bucket name. */
const BUCKET = 'vaults';

/** File name within the user's folder. */
const VAULT_FILENAME = 'vault.enc';

/** Subfolder for versioned backup snapshots. */
const BACKUPS_FOLDER = 'backups';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'disabled';

export interface CloudSyncState {
  status: CloudSyncStatus;
  lastSyncedAt: string | null;
  error: string | null;
  enabled: boolean;
  /** The server refused the last upload (plan, snapshot cap, vault cap); shown in the status line. */
  notice: CloudBackupNotice | null;
}

export interface CloudBackupEntry {
  name: string;
  path: string;
  created_at: string;
  size: number;
  vaultId: string;
  vaultName: string;
}

export type { CloudManifest } from './cloud-manifest.js';

export type CloudSyncNotify = (state: CloudSyncState) => void;

interface CloudTurns {
  /** Uploads read the vault and send it one at a time, so the newest copy is the one that stays, however slow the one before. */
  readonly upload: ReturnType<typeof inTurn>;
  /** What follows each upload (list, snapshot, pruning) keeps the uploads' order, and no upload waits for it. */
  readonly follow: ReturnType<typeof inTurn>;
}

/** By user and vault: a vault that locks and opens again gets a new service, which still waits for an upload of the one before. */
const turnsByVault = new Map<string, CloudTurns>();

function turnsOf(userId: string, vaultId: string | null): CloudTurns {
  const key = `${userId}/${vaultId ?? ''}`;
  const turns = turnsByVault.get(key) ?? { upload: inTurn(), follow: inTurn() };
  turnsByVault.set(key, turns);
  return turns;
}

/** A vault's display name from its file: "/path/to/Work.conduit" is "Work". */
function vaultNameOf(vaultPath: string | null): string {
  return vaultPath?.split(/[\\/]/).pop()?.replace(/\.conduit$/, '') || 'Vault';
}

export class CloudSyncService {
  private authService: AuthService;
  private readonly notify: CloudSyncNotify;
  private userId: string | null = null;
  private vaultId: string | null = null;
  private masterPasswordBuf: Buffer | null = null;
  private vaultPath: string | null = null;
  private snapshot: SnapshotWriter | null = null;
  private enabled = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private uploading = false;
  private pendingMutation = false;

  private state: CloudSyncState = {
    status: 'disabled',
    lastSyncedAt: null,
    error: null,
    enabled: false,
    notice: null,
  };

  /** `notify` tells the window about state changes (default: always the main window). */
  constructor(authService: AuthService, notify?: CloudSyncNotify) {
    this.authService = authService;
    this.notify = notify ?? sendToMainWindow;
  }

  /**
   * Configure the sync service after vault unlock.
   * If enabled=true, starts watching for mutations and hydrates last sync time.
   * `snapshot` (vaults the sync engine manages) backs up a snapshot of the working copy
   * instead of reading `vaultPath`. A plan without cloud backup leaves the service off.
   */
  configure(opts: {
    userId: string;
    vaultId: string;
    masterPassword: string;
    vaultPath: string;
    enabled: boolean;
    snapshot?: SnapshotWriter | null;
  }): void {
    this.userId = opts.userId;
    this.vaultId = opts.vaultId;
    // Store as Buffer so we can zero it on disable
    if (this.masterPasswordBuf) this.masterPasswordBuf.fill(0);
    this.masterPasswordBuf = Buffer.from(opts.masterPassword, 'utf-8');
    this.vaultPath = opts.vaultPath;
    this.snapshot = opts.snapshot ?? null;
    this.enabled = opts.enabled && this.planAllowsBackup();

    if (opts.enabled && !this.enabled) {
      console.warn('[cloud-sync] Not started: the plan does not include cloud backup');
      this.updateState({ status: 'disabled', enabled: false, error: CLOUD_BACKUP_PLAN_MESSAGE, notice: { kind: 'plan' } });
    } else if (opts.enabled) {
      this.updateState({ status: 'idle', enabled: true, error: null, notice: null });
      this.confirmPlanInBackground();
      // Fire-and-forget: hydrate lastSyncedAt from cloud metadata
      this.hydrateLastSyncedAt().catch(() => {});
    } else {
      this.updateState({ status: 'disabled', enabled: false, error: null, notice: null });
    }
  }

  /**
   * Disable cloud sync and clear internal state.
   * Called on vault lock or when user disables sync.
   */
  disable(): void {
    this.clearDebounce();
    this.enabled = false;
    if (this.masterPasswordBuf) {
      this.masterPasswordBuf.fill(0);
      this.masterPasswordBuf = null;
    }
    this.userId = null;
    this.vaultId = null;
    this.vaultPath = null;
    this.snapshot = null;
    this.updateState({ status: 'disabled', enabled: false, error: null, notice: null });
  }

  /**
   * Called by the vault mutation hook. Debounces: waits 5s after the
   * last mutation before uploading.
   */
  notifyMutation(): void {
    if (!this.enabled) return;

    this.clearDebounce();

    if (this.uploading) {
      // An upload is in progress; flag that we need to re-upload when done
      this.pendingMutation = true;
      return;
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.doUpload().catch((err) => {
        console.error('[cloud-sync] Upload failed:', err);
      });
    }, DEBOUNCE_MS);
  }

  /**
   * Force an immediate sync (no debounce).
   */
  async syncNow(): Promise<void> {
    if (!this.enabled) {
      throw new Error('Cloud sync is not enabled');
    }
    if (!(await this.planStillAllowsBackup())) {
      this.stopForPlan();
      throw new Error(CLOUD_BACKUP_PLAN_MESSAGE);
    }
    this.clearDebounce();
    await this.doUpload();
  }

  /**
   * Check if a cloud vault exists for the given user.
   * Checks manifest first (per-vault layout), then falls back to legacy path.
   */
  async hasCloudVault(userId?: string): Promise<boolean> {
    const uid = userId ?? this.userId;
    if (!uid) return false;

    // Check manifest first (per-vault layout)
    const manifest = await this.readManifest(uid);
    if (manifest && Object.keys(manifest.vaults).length > 0) {
      return true;
    }

    // Legacy fallback: check for vault.enc at {userId}/vault.enc
    const db = this.authService.getDb();
    const { data, error } = await db.storage
      .from(BUCKET)
      .list(uid, { limit: 1, search: VAULT_FILENAME });

    if (error) {
      console.warn('[cloud-sync] Failed to check cloud vault:', error.message);
      return false;
    }

    return data.some((f) => f.name === VAULT_FILENAME);
  }

  /**
   * Download and decrypt the cloud vault.
   * Tries per-vault path from manifest first, then falls back to legacy path.
   * Returns the raw SQLite file bytes.
   */
  async downloadVault(masterPassword: string, userId?: string): Promise<Buffer> {
    const uid = userId ?? this.userId;
    if (!uid) throw new Error('No user ID for cloud vault download');

    const db = this.authService.getDb();

    // Try manifest first — download the first (or most recently synced) vault
    const manifest = await this.readManifest(uid);
    if (manifest && Object.keys(manifest.vaults).length > 0) {
      // Pick the most recently synced vault
      const entries = Object.entries(manifest.vaults);
      entries.sort((a, b) => {
        const aTime = a[1].lastSyncedAt ?? '';
        const bTime = b[1].lastSyncedAt ?? '';
        return bTime.localeCompare(aTime);
      });
      const [vId] = entries[0];
      const storagePath = `${uid}/${vId}/${VAULT_FILENAME}`;

      const { data, error } = await db.storage
        .from(BUCKET)
        .download(storagePath);

      if (!error && data) {
        const blob = Buffer.from(await data.arrayBuffer());
        return decryptFromCloud(blob, masterPassword);
      }
      // Fall through to legacy if per-vault download fails
    }

    // Legacy path
    const storagePath = `${uid}/${VAULT_FILENAME}`;
    const { data, error } = await db.storage
      .from(BUCKET)
      .download(storagePath);

    if (error) {
      throw new Error(`Failed to download cloud vault: ${error.message}`);
    }

    const blob = Buffer.from(await data.arrayBuffer());
    return decryptFromCloud(blob, masterPassword);
  }

  /**
   * Delete the cloud vault and all backup snapshots for the current vault.
   * Removes from per-vault path + legacy path, and updates the manifest.
   * It keeps the vault it was called for, so the service may be turned off while it waits.
   */
  async deleteCloudVault(): Promise<void> {
    const { userId, vaultId } = this;
    if (!userId) throw new Error('No user ID for cloud vault deletion');
    // After an upload on its way and what follows it, which would otherwise put files back.
    const turns = turnsOf(userId, vaultId);
    await turns.upload(() => turns.follow(() => this.removeCloudVault(userId, vaultId)));
  }

  private async removeCloudVault(userId: string, vaultId: string | null): Promise<void> {
    const db = this.authService.getDb();
    const filesToDelete: string[] = [];

    // Delete per-vault files if we have a vaultId
    if (vaultId) {
      const prefix = `${userId}/${vaultId}`;
      filesToDelete.push(`${prefix}/${VAULT_FILENAME}`);

      const { data: backups } = await db.storage
        .from(BUCKET)
        .list(`${prefix}/${BACKUPS_FOLDER}`, { limit: 1000 });

      if (backups?.length) {
        for (const file of backups) {
          filesToDelete.push(`${prefix}/${BACKUPS_FOLDER}/${file.name}`);
        }
      }
    }

    // Also delete legacy path files
    filesToDelete.push(`${userId}/${VAULT_FILENAME}`);

    const { data: legacyBackups } = await db.storage
      .from(BUCKET)
      .list(`${userId}/${BACKUPS_FOLDER}`, { limit: 1000 });

    if (legacyBackups?.length) {
      for (const file of legacyBackups) {
        filesToDelete.push(`${userId}/${BACKUPS_FOLDER}/${file.name}`);
      }
    }

    if (filesToDelete.length > 0) {
      const { error } = await db.storage
        .from(BUCKET)
        .remove(filesToDelete);

      if (error) {
        throw new Error(`Failed to delete cloud vault: ${error.message}`);
      }
    }

    // Remove this vault from the manifest
    if (vaultId) {
      await this.removeFromManifest(userId, vaultId);
    }
  }

  /**
   * List versioned backup snapshots for the current vault, sorted newest-first.
   * Uses per-vault path if vaultId is set, otherwise legacy path.
   */
  async listBackups(): Promise<CloudBackupEntry[]> {
    const uid = this.userId;
    if (!uid) return [];

    const db = this.authService.getDb();
    const vid = this.vaultId;
    const backupsPrefix = vid
      ? `${uid}/${vid}/${BACKUPS_FOLDER}`
      : `${uid}/${BACKUPS_FOLDER}`;

    const { data, error } = await db.storage
      .from(BUCKET)
      .list(backupsPrefix, {
        limit: 200,
        sortBy: { column: 'created_at', order: 'desc' },
      });

    if (error) {
      console.warn('[cloud-sync] Failed to list backups:', error.message);
      return [];
    }

    return (data ?? [])
      .filter((f) => f.name.endsWith('.enc'))
      .map((f) => ({
        name: f.name,
        path: `${backupsPrefix}/${f.name}`,
        created_at: f.created_at ?? f.updated_at ?? '',
        size: f.metadata?.size ?? 0,
        vaultId: vid ?? 'legacy',
        vaultName: vaultNameOf(this.vaultPath),
      }));
  }

  /**
   * List backup snapshots from ALL cloud-backed vaults, grouped by vault.
   *
   * Reads the manifest (if present) to discover per-vault backup folders.
   * Falls back to the single-vault legacy layout when no manifest exists.
   */
  async listAllVaultBackups(userId?: string): Promise<CloudBackupEntry[]> {
    const uid = userId ?? this.userId;
    if (!uid) return [];

    const db = this.authService.getDb();

    // Try to read the manifest to discover all vaults
    const manifest = await this.readManifest(uid);

    if (manifest && Object.keys(manifest.vaults).length > 0) {
      // Per-vault storage layout: {userId}/{vaultId}/backups/
      const allBackups: CloudBackupEntry[] = [];

      for (const [vaultId, meta] of Object.entries(manifest.vaults)) {
        const { data, error } = await db.storage
          .from(BUCKET)
          .list(`${uid}/${vaultId}/${BACKUPS_FOLDER}`, {
            limit: 200,
            sortBy: { column: 'created_at', order: 'desc' },
          });

        if (error) {
          console.warn(`[cloud-sync] Failed to list backups for vault ${vaultId}:`, error.message);
          continue;
        }

        const vaultBackups = (data ?? [])
          .filter((f) => f.name.endsWith('.enc'))
          .map((f) => ({
            name: f.name,
            path: `${uid}/${vaultId}/${BACKUPS_FOLDER}/${f.name}`,
            created_at: f.created_at ?? f.updated_at ?? '',
            size: f.metadata?.size ?? 0,
            vaultId,
            vaultName: meta.name,
          }));

        allBackups.push(...vaultBackups);
      }

      // Also include any legacy backups at {userId}/backups/ (pre-migration)
      const { data: legacyData } = await db.storage
        .from(BUCKET)
        .list(`${uid}/${BACKUPS_FOLDER}`, {
          limit: 200,
          sortBy: { column: 'created_at', order: 'desc' },
        });

      if (legacyData?.length) {
        const legacyBackups = legacyData
          .filter((f) => f.name.endsWith('.enc'))
          .map((f) => ({
            name: f.name,
            path: `${uid}/${BACKUPS_FOLDER}/${f.name}`,
            created_at: f.created_at ?? f.updated_at ?? '',
            size: f.metadata?.size ?? 0,
            vaultId: 'legacy',
            vaultName: 'Previous backups',
          }));
        allBackups.push(...legacyBackups);
      }

      return allBackups;
    }

    // No manifest: legacy single-vault layout at {userId}/backups/
    return this.listLegacyBackups(uid);
  }

  /**
   * List backups from the legacy flat layout at {userId}/backups/.
   */
  private async listLegacyBackups(userId: string): Promise<CloudBackupEntry[]> {
    const db = this.authService.getDb();
    const { data, error } = await db.storage
      .from(BUCKET)
      .list(`${userId}/${BACKUPS_FOLDER}`, {
        limit: 200,
        sortBy: { column: 'created_at', order: 'desc' },
      });

    if (error) {
      console.warn('[cloud-sync] Failed to list legacy backups:', error.message);
      return [];
    }

    return (data ?? [])
      .filter((f) => f.name.endsWith('.enc'))
      .map((f) => ({
        name: f.name,
        path: `${userId}/${BACKUPS_FOLDER}/${f.name}`,
        created_at: f.created_at ?? f.updated_at ?? '',
        size: f.metadata?.size ?? 0,
        vaultId: 'legacy',
        vaultName: vaultNameOf(this.vaultPath),
      }));
  }

  /**
   * Download and decrypt a specific backup snapshot.
   */
  async downloadBackup(storagePath: string, masterPassword: string): Promise<Buffer> {
    const db = this.authService.getDb();

    const { data, error } = await db.storage
      .from(BUCKET)
      .download(storagePath);

    if (error) {
      throw new Error(`Failed to download backup: ${error.message}`);
    }

    const blob = Buffer.from(await data.arrayBuffer());
    return decryptFromCloud(blob, masterPassword);
  }

  /**
   * Get the backup_retention_days from the user's tier profile.
   * Returns -1 for unlimited, 0 if unavailable.
   */
  async getBackupRetentionDays(): Promise<number> {
    const authState = this.authService.getAuthState();
    const profile = authState.profile;
    if (!profile) return 0;
    const days = profile.tier?.features?.backup_retention_days;
    if (typeof days === 'number') return days;
    return 0;
  }

  /** A cap from the tier features (max_cloud_backups, max_cloud_backup_vaults); null unknown, -1 unlimited. */
  private tierCap(key: string): number | null {
    return tierLimit(this.authService.getAuthState().profile?.tier?.features, key);
  }

  /**
   * Get the current sync state.
   */
  getState(): CloudSyncState {
    return { ...this.state };
  }

  // ── Private helpers ──────────────────────────────────────

  private readManifest(userId: string): Promise<CloudManifest | null> {
    return readCloudManifest(this.authService.getDb(), BUCKET, userId);
  }

  /** Records the vault in manifest.json; a policy refusal is handled like a refused vault.enc. */
  private async updateManifest(userId: string, vaultId: string, vaultName: string, lastSyncedAt: string, size: number): Promise<void> {
    const error = await writeManifestEntry(this.authService.getDb(), BUCKET, userId, vaultId, { name: vaultName, lastSyncedAt, size });
    if (error !== null && isPolicyRefusal(error)) await this.handleRefusal(userId, vaultId);
  }

  private async removeFromManifest(userId: string, vaultId: string): Promise<void> {
    await writeManifestEntry(this.authService.getDb(), BUCKET, userId, vaultId, null);
  }

  /**
   * Hydrate lastSyncedAt from the cloud vault.enc metadata.
   * Checks per-vault path first, then legacy. Non-blocking, failure is non-fatal.
   */
  private async hydrateLastSyncedAt(): Promise<void> {
    const uid = this.userId;
    if (!uid) return;

    const db = this.authService.getDb();

    // Try per-vault path first
    if (this.vaultId) {
      const { data, error } = await db.storage
        .from(BUCKET)
        .list(`${uid}/${this.vaultId}`, { limit: 1, search: VAULT_FILENAME });

      if (!error && data?.length) {
        const vaultFile = data.find((f) => f.name === VAULT_FILENAME);
        if (vaultFile) {
          const updatedAt = vaultFile.updated_at ?? vaultFile.created_at;
          if (updatedAt) {
            this.updateState({ status: 'synced', lastSyncedAt: updatedAt });
            console.log('[cloud-sync] Hydrated lastSyncedAt from per-vault path:', updatedAt);
            return;
          }
        }
      }
    }

    // Legacy fallback
    const { data, error } = await db.storage
      .from(BUCKET)
      .list(uid, { limit: 1, search: VAULT_FILENAME });

    if (error || !data?.length) return;

    const vaultFile = data.find((f) => f.name === VAULT_FILENAME);
    if (!vaultFile) return;

    const updatedAt = vaultFile.updated_at ?? vaultFile.created_at;
    if (updatedAt) {
      this.updateState({ status: 'synced', lastSyncedAt: updatedAt });
      console.log('[cloud-sync] Hydrated lastSyncedAt from legacy path:', updatedAt);
    }
  }

  /** Uploads a timestamped snapshot ({userId}/{vaultId}/backups/); a policy refusal is the snapshot cap (S17). */
  private async uploadVersionedSnapshot(userId: string, vaultId: string, blob: Buffer): Promise<void> {
    const storagePath = `${userId}/${vaultId}/${BACKUPS_FOLDER}/${snapshotFileName(new Date())}`;
    const { error } = await this.authService.getDb().storage
      .from(BUCKET)
      .upload(storagePath, blob, { contentType: 'application/octet-stream' });
    if (error && isPolicyRefusal(error)) {
      console.warn('[cloud-sync] Snapshot refused: the backup snapshot limit is reached');
      this.updateState({ notice: { kind: 'full' } });
      return;
    }
    if (error) throw new Error(`Snapshot upload failed: ${error.message}`);
    if (this.state.notice?.kind === 'full') this.updateState({ notice: null });
    console.log('[cloud-sync] Versioned snapshot uploaded:', storagePath);
  }

  /** Before a snapshot: remove the oldest so at most max_cloud_backups - 1 remain (the server refuses more). */
  private async pruneBackupsByCount(): Promise<void> {
    const toDelete = countPruneTargets(await this.listBackups(), this.tierCap(MAX_CLOUD_BACKUPS_FEATURE));
    if (toDelete.length === 0) return;
    const { error } = await this.authService.getDb().storage.from(BUCKET).remove([...toDelete]);
    if (error) console.warn('[cloud-sync] Failed to prune backups by count:', error.message);
    else console.log(`[cloud-sync] Pruned ${toDelete.length} backup(s) over the snapshot limit`);
  }

  /** Manifest, then the count prune and the snapshot; the age prune runs even when the snapshot fails. */
  private async afterUpload(userId: string, vaultId: string, vaultName: string, lastSyncedAt: string, blob: Buffer): Promise<void> {
    await this.updateManifest(userId, vaultId, vaultName, lastSyncedAt, blob.length);
    try {
      await this.pruneBackupsByCount();
      await this.uploadVersionedSnapshot(userId, vaultId, blob);
    } finally {
      await this.pruneOldBackups();
    }
  }

  /**
   * A policy refused vault.enc or manifest.json (S16, S24). The server is the truth: when the
   * plan still allows backup, a vault folder that does not exist yet means the vault-folder cap.
   */
  private async handleRefusal(userId: string, vaultId: string): Promise<void> {
    if (!(await this.planStillAllowsBackup())) {
      this.stopForPlan();
      return;
    }
    const { data } = await this.authService.getDb().storage.from(BUCKET).list(`${userId}/${vaultId}`, { limit: 1 });
    const notice: CloudBackupNotice =
      data !== null && data.length === 0 ? { kind: 'vaults-full', vaults: this.tierCap(MAX_CLOUD_BACKUP_VAULTS_FEATURE) } : { kind: 'plan' };
    console.warn('[cloud-sync] Upload refused by the server', { notice: notice.kind });
    this.updateState({ status: 'error', error: noticeMessage(notice), notice });
  }

  /**
   * Delete backup snapshots older than the tier's retention period.
   */
  private async pruneOldBackups(): Promise<void> {
    const retentionDays = await this.getBackupRetentionDays();
    if (retentionDays === -1) return; // unlimited
    if (retentionDays <= 0) return; // no access or unknown

    const backups = await this.listBackups();
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const toDelete = backups
      .filter((b) => b.created_at && new Date(b.created_at) < cutoff)
      .map((b) => b.path);

    if (toDelete.length === 0) return;

    const db = this.authService.getDb();
    const { error } = await db.storage
      .from(BUCKET)
      .remove(toDelete);

    if (error) {
      console.warn('[cloud-sync] Failed to prune old backups:', error.message);
    } else {
      console.log(`[cloud-sync] Pruned ${toDelete.length} backup(s) older than ${retentionDays} day(s)`);
    }
  }

  /** The plan may have changed since unlock (downgrade): re-checked before every upload. */
  private planAllowsBackup(): boolean {
    try {
      return cloudBackupPlanAllows(this.authService.getAuthState(), readSettings(), Date.now());
    } catch (err) {
      console.warn('[cloud-sync] Plan check failed, cloud backup paused:', (err as Error)?.message ?? err);
      return false;
    }
  }

  /**
   * The plan as the server has it now: the auth state's profile is read at sign-in, so a downgrade
   * since then is only seen after reloadProfile. A failed read (offline) leaves the last known plan.
   */
  private async planStillAllowsBackup(): Promise<boolean> {
    try {
      await this.authService.reloadProfile();
    } catch (err) {
      console.warn('[cloud-sync] Could not re-read the plan; using the last known one:', (err as Error)?.message ?? err);
    }
    return this.planAllowsBackup();
  }

  /** Unlock configures from the profile read at sign-in; a plan changed since then turns backup off. */
  private confirmPlanInBackground(): void {
    this.planStillAllowsBackup()
      .then((allowed) => {
        if (!allowed && this.enabled) this.stopForPlan();
      })
      .catch(() => {});
  }

  private stopForPlan(): void {
    console.warn('[cloud-sync] Upload skipped: the plan no longer includes cloud backup');
    this.clearDebounce();
    this.enabled = false;
    this.updateState({ status: 'disabled', enabled: false, error: CLOUD_BACKUP_PLAN_MESSAGE, notice: { kind: 'plan' } });
  }

  private async doUpload(): Promise<void> {
    if (!this.userId) return;
    await turnsOf(this.userId, this.vaultId).upload(() => this.uploadVault());
  }

  private async uploadVault(): Promise<void> {
    // Snapshot values when its turn comes to avoid races with disable()
    const userId = this.userId;
    const vaultId = this.vaultId;
    const masterPasswordBuf = this.masterPasswordBuf;
    const vaultPath = this.vaultPath;
    const snapshot = this.snapshot;

    if (!userId || !vaultId || !masterPasswordBuf || !vaultPath) {
      return;
    }

    this.uploading = true;
    this.pendingMutation = false;

    try {
      if (!(await this.planStillAllowsBackup())) {
        this.stopForPlan();
        return;
      }
      if (this.passwordReplaced(masterPasswordBuf)) return;
      this.updateState({ status: 'syncing', error: null });
      const blob = await this.packVault({ vaultPath, snapshot }, masterPasswordBuf);
      if (blob === null) return;

      // Upload to cloud storage at per-vault path: {userId}/{vaultId}/vault.enc
      const db = this.authService.getDb();
      const storagePath = `${userId}/${vaultId}/${VAULT_FILENAME}`;

      const { error } = await db.storage
        .from(BUCKET)
        .upload(storagePath, blob, {
          upsert: true,
          contentType: 'application/octet-stream',
        });

      if (error && isPolicyRefusal(error)) {
        await this.handleRefusal(userId, vaultId);
        return;
      }
      if (error) {
        throw new Error(error.message);
      }

      const now = new Date().toISOString();
      const keepFull = this.state.notice?.kind === 'full' ? this.state.notice : null;
      this.updateState({ status: 'synced', lastSyncedAt: now, error: null, notice: keepFull });
      console.log('[cloud-sync] Upload complete at', now, `(vault: ${vaultId})`);

      turnsOf(userId, vaultId)
        .follow(() => this.afterUpload(userId, vaultId, vaultNameOf(vaultPath), now, blob))
        .catch((err) => console.warn('[cloud-sync] Manifest/snapshot/prune failed:', err));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      console.error('[cloud-sync] Upload error:', msg);
      this.updateState({ status: 'error', error: msg });
    } finally {
      this.uploading = false;

      // If a mutation arrived during upload, schedule another upload
      if (this.pendingMutation && this.enabled) {
        this.pendingMutation = false;
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          this.doUpload().catch((err) => {
            console.error('[cloud-sync] Retry upload failed:', err);
          });
        }, DEBOUNCE_MS);
      }
    }
  }

  /** The vault as its cloud copy; null when the vault locked, or its password changed, meanwhile. */
  private async packVault(source: BackupSource, masterPasswordBuf: Buffer): Promise<Buffer | null> {
    const fileBuffer = await readBackupBytes(source);
    // A lock or password change during the wait zeroed this buffer.
    if (this.passwordReplaced(masterPasswordBuf)) return null;
    // 0x01, or 0x02 (deflated) when a 0x01 blob would not fit the bucket
    const blob = await packVaultForCloud(fileBuffer, masterPasswordBuf.toString('utf-8'));
    return this.passwordReplaced(masterPasswordBuf) ? null : blob;
  }

  /** Whether the vault locked, or its password changed, since an upload took `masterPasswordBuf`; an open vault is then uploaded again. */
  private passwordReplaced(masterPasswordBuf: Buffer): boolean {
    if (this.masterPasswordBuf === masterPasswordBuf) return false;
    console.warn('[cloud-sync] Upload skipped: the vault locked or its password changed');
    this.pendingMutation = true;
    return true;
  }

  private updateState(partial: Partial<CloudSyncState>): void {
    this.state = { ...this.state, ...partial };
    this.notifyRenderer();
  }

  private notifyRenderer(): void {
    this.notify(this.state);
  }

  private clearDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}

export const CLOUD_SYNC_STATE_EVENT = 'cloud-sync:state-changed';

function sendToMainWindow(state: CloudSyncState): void {
  AppState.getInstance().getMainWindow()?.webContents.send(CLOUD_SYNC_STATE_EVENT, state);
}
