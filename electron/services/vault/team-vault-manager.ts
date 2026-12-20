/**
 * Team vault lifecycle manager.
 *
 * Orchestrates creation, opening, member management, and VEK rotation
 * for team-shared vaults. Coordinates between the local ConduitVault,
 * server cloud state, and TeamSyncService.
 */

import path from 'node:path';
import type { ConduitDb } from '../backend/conduit-db.js';
import { ConduitVault } from './vault.js';
import { TeamSyncService } from './team-sync.js';
import { openTeamCache, rotationRows } from './team-rotation.js';
import {
  generateVEK,
  wrapVEK,
  unwrapVEK,
  loadPrivateKey,
  derivePublicKey,
  identityPins,
} from './team-crypto.js';
import { createIdentityKeys, type IdentityKeys, type IdentityKeyStatus, type ListedIdentityKey } from './identity-keys.js';
import type { IdentityPinStore } from './identity-pin-store.js';
import type { AuthService } from '../auth/auth-service.js';
import type { VaultLockService } from './vault-lock.js';
import { OpenVaultRegistry } from '../open-vaults.js';
import { getDataDir, getEnvConfig } from '../env-config.js';
import { OPEN_CANCELLED_MESSAGE } from '../vault-session/open-errors.js';

// ---------- Types ----------

export interface TeamVaultInfo {
  id: string;
  teamId: string;
  name: string;
  description: string | null;
  keyVersion: number;
  rotationPending: boolean;
  createdAt: string;
}

export interface TeamVaultMemberInfo {
  user_id: string;
  role: 'admin' | 'editor' | 'viewer';
  user_display_name?: string;
  user_email?: string;
  created_at: string;
}

/** What the window tells the user about teammates' identity keys. */
export type IdentityNotice =
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'admins-waiting'; readonly teamVaultId: string; readonly vaultName: string | null; readonly names: readonly string[] };

// ---------- Manager ----------

interface OpenTeamVault {
  rotating?: boolean;
  keyVersion: number;
  readonly vault: ConduitVault;
  sync: TeamSyncService | null;
  name: string | null;
  readonly teamId: string;
}

function checkMembershipSync(error: { hint?: string | null } | null): void {
  if (error?.hint === 'vault_membership_sync_failed') {
    throw new Error('Membership changed, but Realtime access could not be confirmed. Contact support.');
  }
}

interface MemberReceipt {
  team_vault_id: string;
  user_id: string;
  key_version: number;
}

/** No fallback to separate membership and key writes, even when connected to an older server. */
async function addWithWrap(
  db: ConduitDb, vaultId: string, userId: string, role: TeamVaultMemberInfo['role'],
  version: number, wrapped: ReturnType<typeof wrapVEK>,
): Promise<void> {
  const { data, error } = await db.rpc<MemberReceipt>('add_team_vault_member', {
    p_vault_id: vaultId, p_expected_version: version, p_role: role,
    p_wrap: {
      user_id: userId,
      ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64,
      encrypted_vek_b64: wrapped.encryptedVekB64,
    },
  });
  checkMembershipSync(error);
  if (error || data?.user_id !== userId || data.team_vault_id !== vaultId || data.key_version !== version) {
    if (error?.code === '40001') throw new Error('The vault key changed. Reopen the vault and try again.');
    if (error?.code === 'PGRST202') throw new Error('The server needs an update before changing vault membership.');
    throw new Error('Could not confirm vault membership. Refresh the members before retrying.');
  }
}

export class TeamVaultManager {
  private authService: AuthService;
  private vaultLock: VaultLockService | null = null;
  /** Every open team vault by id, each with its own sync (and cloud lock in VaultLockService). */
  private readonly open = new Map<string, OpenTeamVault>();
  /** Opens still in progress; a lock of every vault stops each before it holds its vault. */
  private readonly opening = new Set<{ cancelled: boolean }>();
  private readonly closedListeners: Array<(vaultId: string) => void> = [];
  private readonly identityListeners: Array<(notice: IdentityNotice) => void> = [];
  private readonly identityKeys: IdentityKeys;

  constructor(
    authService: AuthService,
    private readonly openVaults = new OpenVaultRegistry<ConduitVault>(),
    pins: IdentityPinStore = identityPins,
  ) {
    this.authService = authService;
    this.identityKeys = createIdentityKeys({
      pins,
      account: () => this.requireUserId(),
      ownPublic: async () => {
        const privateDer = await loadPrivateKey(this.requireUserId());
        if (!privateDer) throw new Error('No identity key found. Set up your identity key first.');
        try {
          return derivePublicKey(privateDer);
        } finally {
          privateDer.fill(0);
        }
      },
      activeKeys: (userId) => this.activeKeysOf(userId),
      refused: (message) => this.notifyIdentity({ kind: 'refused', message }),
    });
  }

  /** Called with each notice about a teammate's identity key. */
  onIdentityNotice(listener: (notice: IdentityNotice) => void): void {
    this.identityListeners.push(listener);
  }

  private notifyIdentity(notice: IdentityNotice): void {
    for (const listener of this.identityListeners) {
      try {
        listener(notice);
      } catch (err) {
        console.error('[team-vault] an identity notice listener failed', { name: err instanceof Error ? err.name : 'Error' });
      }
    }
  }

  private async activeKeysOf(userId: string): Promise<ListedIdentityKey[]> {
    const { data, error } = await this.authService.getDb()
      .from('user_public_keys')
      .select('id, public_key_b64, created_at')
      .eq('user_id', userId)
      .eq('is_active', true);
    if (error) throw new Error(`Couldn't read a teammate's identity key: ${error.message}`);
    return ((data ?? []) as Record<string, unknown>[]).flatMap((r) =>
      typeof r.public_key_b64 === 'string' && r.public_key_b64 !== ''
        ? [{
          id: String(r.id ?? ''),
          publicKey: r.public_key_b64,
          createdAt: typeof r.created_at === 'string' ? r.created_at : null,
        }]
        : []);
  }

  /** Display names of a team's members by user id (email when there is no name). */
  private async teamNames(teamId: string | null): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (!teamId) return names;
    const { data } = await this.authService.getDb().rpc('get_team_members_with_email', { p_team_id: teamId });
    for (const tm of (data ?? []) as Record<string, unknown>[]) {
      const name = (tm.user_display_name as string | undefined) || (tm.user_email as string | undefined);
      if (typeof tm.user_id === 'string' && name) names.set(tm.user_id, name);
    }
    return names;
  }

  private static who(names: Map<string, string>, userId: string): string {
    return names.get(userId) ?? 'A teammate';
  }

  /** Set the vault lock service reference (called after construction). */
  setVaultLockService(lockService: VaultLockService): void {
    this.vaultLock = lockService;
  }

  /** An open team vault, in front or not (null when it is not open). */
  vaultOf(vaultId: string): ConduitVault | null {
    return this.open.get(vaultId)?.vault ?? null;
  }

  /** The sync of an open team vault (null when it is not open). */
  syncOf(vaultId: string): TeamSyncService | null {
    return this.open.get(vaultId)?.sync ?? null;
  }

  /** The team of an open team vault (null when it is not open). */
  teamIdOf(vaultId: string): string | null {
    return this.open.get(vaultId)?.teamId ?? null;
  }

  /** Every open team vault, in the order opened. */
  openVaultIds(): string[] {
    return [...this.open.keys()];
  }

  /** Every open in progress fails before it holds its vault, which it locks. */
  cancelOpening(): void {
    for (const ticket of this.opening) ticket.cancelled = true;
  }

  /** The compatibility API still accepts direct role changes without pruning folder access. */
  async adminEnabled(): Promise<boolean> {
    const account = this.requireUserId();
    const config = getEnvConfig();
    if (config.environment === 'preview' && config.appwriteProjectId === 'conduit-dev'
      && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(config.appwriteEndpoint).hostname)) return true;
    const { data, error } = await this.authService.getDb().from('tiers').select('name, features').eq('name', 'team').single();
    return !error && data?.name === 'team' && data.features?.coordinated_vault_admin === true && this.requireUserId() === account;
  }

  private async requireAdminSupport(): Promise<void> {
    if (!(await this.adminEnabled())) throw new Error('Team vault administration is temporarily unavailable while the service is being updated.');
  }

  /** Create the vault, creator membership and first key wrap in one server operation. */
  async createTeamVault(name: string, teamId: string, description?: string): Promise<TeamVaultInfo> {
    await this.requireAdminSupport();
    const db = this.authService.getDb();
    const userId = this.requireUserId();
    const privateDer = await loadPrivateKey(userId);
    if (!privateDer) throw new Error('No identity key found. Set up your identity key first.');
    const vek = generateVEK();
    try {
      const wrapped = wrapVEK(vek, derivePublicKey(privateDer));
      const { data: row, error } = await db.rpc('create_team_vault', {
        p_team_id: teamId, p_name: name, p_description: description ?? null,
        p_wrap: {
          user_id: userId, ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64, encrypted_vek_b64: wrapped.encryptedVekB64,
        },
      });
      checkMembershipSync(error);
      if (error?.code === 'PGRST202') throw new Error('The server needs an update before creating a team vault.');
      if (error || !row || typeof row.id !== 'string' || row.team_id !== teamId || row.created_by !== userId || row.key_version !== 1) {
        throw new Error('Could not confirm vault creation. Refresh the team vaults before retrying.');
      }
      if (this.requireUserId() !== userId) throw new Error(OPEN_CANCELLED_MESSAGE);
      // A lost reply or a local file error must never delete a committed team vault.
      const vault = new ConduitVault(this.getTeamVaultLocalPath(row.id));
      try {
        vault.initializeWithKey(vek);
        vault.setTeamVaultId(row.id);
      } finally {
        vault.lock();
      }
      return { id: row.id, teamId, name, description: description ?? null, keyVersion: 1, rotationPending: false, createdAt: row.created_at as string };
    } finally {
      vek.fill(0);
    }
  }

  /**
   * Open an existing team vault.
   *
   * 1. Fetch wrapped VEK from the server
   * 2. Unwrap with local private key
   * 3. Create/open local cache file
   * 4. unlockWithKey()
   * 5. Start TeamSyncService
   */
  async openTeamVault(teamVaultId: string): Promise<ConduitVault> {
    // An open vault is never held twice: opening it again brings it to front. Other vaults stay open.
    const held = this.open.get(teamVaultId);
    if (held !== undefined) {
      this.openVaults.activate(teamVaultId);
      return held.vault;
    }
    const ticket = { cancelled: false };
    this.opening.add(ticket);
    try {
      return await this.openAndHold(teamVaultId, ticket);
    } catch (err) {
      this.releaseLockOfFailedOpen(teamVaultId);
      throw err;
    } finally {
      this.opening.delete(ticket);
    }
  }

  private releaseLockOfFailedOpen(teamVaultId: string): void {
    if (!this.vaultLock?.holds(teamVaultId) || this.open.has(teamVaultId)) return;
    this.vaultLock.releaseCloudLock(teamVaultId).catch((err) => {
      console.warn('[team-vault] Failed to release cloud lock after a failed open:', err);
    });
  }

  private async openAndHold(teamVaultId: string, ticket: { readonly cancelled: boolean }): Promise<ConduitVault> {
    const db = this.authService.getDb();
    const userId = this.requireUserId();

    // Load identity key pair
    const privateDer = await loadPrivateKey(userId);
    if (!privateDer) {
      throw new Error('No identity key found. Set up your identity key first.');
    }
    const publicDer = derivePublicKey(privateDer);

    // 1. Fetch vault info
    const { data: vaultRow, error: vaultError } = await db
      .from('team_vaults')
      .select('*')
      .eq('id', teamVaultId)
      .single();

    if (vaultError || !vaultRow) {
      throw new Error(`Team vault not found: ${vaultError?.message ?? 'unknown'}`);
    }

    // 1b. Lock acquisition for Pro users (non-team-tier)
    // Team-tier users have concurrent access; Pro users need exclusive locks.
    if (this.vaultLock) {
      const profile = this.authService.getAuthState().profile;
      const isTeamTier = profile?.is_team_member === true;

      if (!isTeamTier) {
        const lockResult = await this.vaultLock.acquireCloudLock(teamVaultId);
        if (!lockResult.success) {
          throw new Error(JSON.stringify({
            type: 'VAULT_LOCKED',
            lockedByEmail: lockResult.userEmail ?? 'another user',
            lockedAt: lockResult.lockedAt ?? new Date().toISOString(),
          }));
        }
      }
    }

    // 2. Fetch wrapped VEK for this user
    const { data: wrapRow, error: wrapError } = await db
      .from('vault_key_wraps')
      .select('*')
      .eq('team_vault_id', teamVaultId)
      .eq('user_id', userId)
      .eq('key_version', vaultRow.key_version)
      .single();

    if (wrapError || !wrapRow) {
      // Distinguish "not a vault member" from "member without key wrap"
      const { data: membership } = await db
        .from('team_vault_members')
        .select('user_id')
        .eq('team_vault_id', teamVaultId)
        .eq('user_id', userId)
        .single();

      if (!membership) {
        throw new Error('You are not a member of this vault. Ask a vault admin to check your access.');
      }
      throw new Error('Your key for this vault is missing or outdated. Keep your local vault and contact support.');
    }

    // 3. Unwrap VEK
    const vek = unwrapVEK(
      {
        ephemeralPublicKeyB64: wrapRow.ephemeral_public_key_b64 as string,
        encryptedVekB64: wrapRow.encrypted_vek_b64 as string,
      },
      privateDer,
      publicDer,
    );

    try {
      // 4. Open/create local vault cache
      const localPath = this.getTeamVaultLocalPath(teamVaultId);
      const vault = new ConduitVault(localPath);

      if (vault.exists()) {
        await openTeamCache(vault, vek, {
          db, id: teamVaultId, userId, privateDer, publicDer, version: vaultRow.key_version,
          assertCurrent: () => {
            if (ticket.cancelled || this.requireUserId() !== userId) throw new Error(OPEN_CANCELLED_MESSAGE);
          },
        });
      } else {
        vault.initializeWithKey(vek);
        vault.setTeamVaultId(teamVaultId);
      }

      // 4b. Team admins not yet in this vault are added by hand, after comparing safety numbers
      void this.noticeWaitingAdmins(teamVaultId, vaultRow.team_id as string, typeof vaultRow.name === 'string' ? vaultRow.name : null, userId);

      if (ticket.cancelled) {
        vault.lock();
        throw new Error(OPEN_CANCELLED_MESSAGE);
      }

      // 5. Start sync service
      const syncService = new TeamSyncService(this.authService);
      this.startTeamSync(syncService, vault, vek, teamVaultId, vaultRow.key_version);

      // Wire mutation callback to sync
      vault.setOnMutation((mutation) => {
        syncService.onMutation(mutation);
      });

      this.holdOpen(vault, teamVaultId, typeof vaultRow.name === 'string' ? vaultRow.name : null, vaultRow.team_id as string, syncService, vaultRow.key_version as number);

      return vault;
    } finally {
      privateDer.fill(0);
      // Zero the VEK copy (sync service has its own copy)
      vek.fill(0);
    }
  }

  /** Team admins with an identity key who are not in this vault: a vault admin who opens it is told. */
  async waitingAdmins(teamVaultId: string): Promise<Array<{ user_id: string; name: string }>> {
    const db = this.authService.getDb();
    const { data: vault } = await db.from('team_vaults').select('team_id').eq('id', teamVaultId).single();
    const teamId = (vault?.team_id as string | undefined) ?? null;
    if (!teamId) return [];
    const { data: admins } = await db.from('team_members').select('user_id').eq('team_id', teamId).eq('role', 'admin');
    const { data: members } = await db.from('team_vault_members').select('user_id, role').eq('team_vault_id', teamVaultId);
    const inVault = new Set(((members ?? []) as Record<string, unknown>[]).map((m) => m.user_id));
    const names = await this.teamNames(teamId);
    const waiting: Array<{ user_id: string; name: string }> = [];
    for (const admin of (admins ?? []) as Record<string, unknown>[]) {
      const id = admin.user_id as string;
      if (inVault.has(id) || (await this.activeKeysOf(id)).length === 0) continue;
      waiting.push({ user_id: id, name: TeamVaultManager.who(names, id) });
    }
    return waiting;
  }

  private async noticeWaitingAdmins(teamVaultId: string, teamId: string, vaultName: string | null, userId: string): Promise<void> {
    try {
      const { data: me } = await this.authService.getDb()
        .from('team_vault_members').select('user_id, role').eq('team_vault_id', teamVaultId).eq('user_id', userId).single();
      if (me?.role !== 'admin' || !teamId || !(await this.adminEnabled())) return;
      const waiting = await this.waitingAdmins(teamVaultId);
      if (waiting.length > 0) this.notifyIdentity({ kind: 'admins-waiting', teamVaultId, vaultName, names: waiting.map((w) => w.name) });
    } catch (err) {
      console.warn('[team-vault] could not check for team admins waiting to join', { name: err instanceof Error ? err.name : 'Error' });
    }
  }

  /** Each person's identity key as this computer sees it: trusted, new, changed, several or none, with its safety number. */
  identityKeyStatuses(userIds: readonly string[]): Promise<IdentityKeyStatus[]> {
    return Promise.all([...new Set(userIds)].map((id) => this.identityKeys.status(id)));
  }

  /** Trusts a teammate's current key after the user compared its safety number with them. */
  async trustIdentityKey(teamId: string | null, userId: string, fingerprint: string): Promise<void> {
    const names = await this.teamNames(teamId);
    await this.identityKeys.trust(userId, TeamVaultManager.who(names, userId), fingerprint);
  }

  /** Your own safety number, or null before team access is set up on this computer. */
  async ownFingerprint(): Promise<string | null> {
    const privateDer = await loadPrivateKey(this.requireUserId());
    if (!privateDer) return null;
    privateDer.fill(0);
    return (await this.identityKeys.status(this.requireUserId())).fingerprint;
  }

  /**
   * Holds an opened vault beside the others and brings it to front. Two overlapping opens of the
   * same vault: the earlier one is closed, not dropped, and the later keeps the cloud lock both took.
   */
  private holdOpen(vault: ConduitVault, id: string, name: string | null, teamId: string, sync: TeamSyncService | null = null, keyVersion = 1): void {
    if (this.open.has(id)) this.closeHeld(id, { releaseCloudLock: false, notify: false });
    this.open.set(id, { vault, sync, name, teamId, keyVersion });
    this.openVaults.open({ id, kind: 'team', vault, name, teamId });
  }

  /** Called with the vault id after an open team vault is locked and closed. */
  onClosed(listener: (vaultId: string) => void): void {
    this.closedListeners.push(listener);
  }

  /** Close one open team vault. Other team vaults stay open. */
  closeTeamVault(vaultId: string): void {
    this.closeHeld(vaultId, { releaseCloudLock: true, notify: true });
  }

  /** Close every open team vault. */
  closeAllTeamVaults(): void {
    for (const id of this.openVaultIds()) this.closeTeamVault(id);
  }

  private closeHeld(id: string, opts: { releaseCloudLock: boolean; notify: boolean }): void {
    const held = this.open.get(id);
    if (held === undefined) return;
    this.open.delete(id);
    held.sync?.stop();
    held.vault.lock();
    if (opts.releaseCloudLock && this.vaultLock) {
      this.vaultLock.releaseCloudLock(id).catch((err) => {
        console.warn('[team-vault] Failed to release cloud lock on close:', err);
      });
    }
    this.openVaults.close(id);
    if (opts.notify) this.notifyClosed(id);
  }

  private notifyClosed(vaultId: string): void {
    for (const listener of this.closedListeners) {
      try {
        listener(vaultId);
      } catch (err) {
        console.error('[team-vault] a close listener failed', { name: err instanceof Error ? err.name : 'Error' });
      }
    }
  }

  /**
   * Add a member to a team vault.
   *
   * 1. Fetch member's public key
   * 2. Unwrap our copy of the VEK
   * 3. Re-wrap for the new member
   * 4. Insert vault_key_wraps + team_vault_members
   *
   * `fingerprint` is the safety number the user was shown for the new member: a key seen for the
   * first time is used only when it matches, and a trusted key only when it is still that key.
   */
  async addMember(
    teamVaultId: string,
    targetUserId: string,
    role: 'admin' | 'editor' | 'viewer' = 'editor',
    fingerprint?: string,
  ): Promise<void> {
    await this.requireAdminSupport();
    const db = this.authService.getDb();
    const userId = this.requireUserId();

    // Verify we're an admin of this vault
    await this.requireVaultAdmin(db, teamVaultId, userId);

    // Load our identity key pair
    const privateDer = await loadPrivateKey(userId);
    if (!privateDer) {
      throw new Error('No identity key found.');
    }
    const publicDer = derivePublicKey(privateDer);

    // Fetch the vault's current key version
    const { data: vaultRow } = await db
      .from('team_vaults')
      .select('key_version, team_id')
      .eq('id', teamVaultId)
      .single();

    if (!vaultRow) throw new Error('Team vault not found');
    const keyVersion = vaultRow.key_version as number;
    const names = await this.teamNames((vaultRow.team_id as string | undefined) ?? null);
    const targetPubDer = await this.identityKeys.keyFor(targetUserId, TeamVaultManager.who(names, targetUserId), { kind: 'shown', fingerprint });

    // Fetch our wrapped VEK
    const { data: ourWrap } = await db
      .from('vault_key_wraps')
      .select('*')
      .eq('team_vault_id', teamVaultId)
      .eq('user_id', userId)
      .eq('key_version', keyVersion)
      .single();

    if (!ourWrap) throw new Error('Cannot find your key wrap for this vault');

    // Unwrap our VEK
    const vek = unwrapVEK(
      {
        ephemeralPublicKeyB64: ourWrap.ephemeral_public_key_b64 as string,
        encryptedVekB64: ourWrap.encrypted_vek_b64 as string,
      },
      privateDer,
      publicDer,
    );

    try {
      await addWithWrap(db, teamVaultId, targetUserId, role, keyVersion, wrapVEK(vek, targetPubDer));
    } finally {
      vek.fill(0);
    }
  }

  /**
   * Remove a member from a team vault.
   * Deletes their key wrap and membership, flags rotation pending.
   */
  async removeMember(teamVaultId: string, targetUserId: string): Promise<void> {
    await this.requireAdminSupport();
    const db = this.authService.getDb();
    const userId = this.requireUserId();

    await this.requireVaultAdmin(db, teamVaultId, userId);

    // Cannot remove yourself
    if (targetUserId === userId) {
      throw new Error('Cannot remove yourself from the vault');
    }

    const { data, error } = await db.rpc<MemberReceipt>('remove_team_vault_member', {
      p_vault_id: teamVaultId, p_user_id: targetUserId,
    });
    checkMembershipSync(error);
    if (error?.code === 'PGRST202') throw new Error('The server needs an update before removing a vault member.');
    if (error?.code === '54000') {
      throw new Error('This removal exceeds the safe transaction limit. Access has not been revoked. Contact support.');
    }
    if (error || data?.team_vault_id !== teamVaultId || data.user_id !== targetUserId || !Number.isSafeInteger(data.key_version) || data.key_version < 1) {
      throw new Error('Could not confirm member removal. Refresh the members before retrying.');
    }
  }

  /**
   * Update a member's vault role.
   * Only vault admins can change roles. Cannot change your own role.
   * Cascades: prunes folder permissions that exceed the new ceiling.
   */
  async updateMemberRole(
    teamVaultId: string,
    targetUserId: string,
    newRole: 'admin' | 'editor' | 'viewer',
  ): Promise<void> {
    await this.requireAdminSupport();
    const db = this.authService.getDb();
    const userId = this.requireUserId();
    await this.requireVaultAdmin(db, teamVaultId, userId);

    if (targetUserId === userId) throw new Error('Cannot change your own vault role');

    // The server prunes obsolete folder grants in the same transaction as this role change.
    const { data, error } = await db
      .from('team_vault_members')
      .update({ role: newRole })
      .eq('team_vault_id', teamVaultId)
      .eq('user_id', targetUserId)
      .select('user_id, role')
      .single();
    checkMembershipSync(error);
    if (error || data?.user_id !== targetUserId || data?.role !== newRole) {
      throw new Error('Could not confirm the vault role change. Refresh the members before retrying.');
    }
  }

  /**
   * Enroll a user as admin in all team vaults they're not already a member of.
   * For vaults where they're already a member, upgrade their role to admin.
   * Used when promoting a team member to team admin. A key seen for the first time is used only with
   * the safety number the user was shown (`fingerprint`).
   */
  async enrollAdminInAllVaults(teamId: string, targetUserId: string, fingerprint?: string): Promise<void> {
    await this.requireAdminSupport();
    const db = this.authService.getDb();
    this.requireUserId();

    const { data: vaults, error } = await db.from('team_vaults').select('id').eq('team_id', teamId);
    if (error || !vaults) throw new Error('Could not check which team vaults need a new admin.');
    for (const vault of vaults) {
      const vaultId = vault.id as string;
      const { data: existing, error: lookupError } = await db
        .from('team_vault_members')
        .select('user_id, role')
        .eq('team_vault_id', vaultId)
        .eq('user_id', targetUserId)
        .maybeSingle();
      if (lookupError) throw new Error('Could not verify vault membership. Refresh the members before retrying.');
      if (!existing) await this.addMember(vaultId, targetUserId, 'admin', fingerprint);
      else if (existing.role !== 'admin') await this.updateMemberRole(vaultId, targetUserId, 'admin');
    }
  }

  private startTeamSync(sync: TeamSyncService, vault: ConduitVault, key: Buffer, id: string, version: number): void {
    sync.start(vault, key, id, false, version, () => {
      const held = this.open.get(id);
      if (held?.sync === sync && !held.rotating) this.closeTeamVault(id);
    });
  }

  /** Publish all encrypted fields and wraps as a single guarded server operation.
   * An interrupted client can migrate its prior local cache on the next open. */
  async rotateVEK(teamVaultId: string): Promise<void> {
    await this.requireAdminSupport();
    const held = this.open.get(teamVaultId);
    if (!held) throw new Error('Vault must be open to rotate keys');
    if (held.rotating) throw new Error('This vault key is already being rotated.');
    held.rotating = true;
    try {
      await this.rotateOpenVault(teamVaultId, held);
    } finally {
      held.rotating = false;
      if (this.open.get(teamVaultId) === held && held.sync?.needsReopen) this.closeTeamVault(teamVaultId);
    }
  }

  private async rotateOpenVault(teamVaultId: string, held: OpenTeamVault): Promise<void> {
    const db = this.authService.getDb();
    const userId = this.requireUserId();
    await this.requireVaultAdmin(db, teamVaultId, userId);
    const assertCurrent = () => {
      if (this.open.get(teamVaultId) !== held || this.requireUserId() !== userId) throw new Error(OPEN_CANCELLED_MESSAGE);
    };
    const { data: vaultRow, error } = await db.from('team_vaults').select('key_version').eq('id', teamVaultId).single();
    if (error || !vaultRow || vaultRow.key_version !== held.keyVersion) {
      throw new Error('Could not verify the current vault key. Close and reopen the vault.');
    }
    // Vault administration permits inserting wraps. Activating them also requires team administration.
    const team = await db.from('team_members').select('role').eq('team_id', held.teamId).eq('user_id', userId).single();
    if (team.error || team.data?.role !== 'admin') throw new Error('A team admin must rotate this vault key.');
    const previousVersion = held.keyVersion;
    const names = await this.teamNames(held.teamId);
    const members = await db.from('team_vault_members').select('user_id, role').eq('team_vault_id', teamVaultId);
    if (members.error || !members.data?.some((member: { user_id: string }) => member.user_id === userId)) {
      throw new Error('Cannot verify the vault membership');
    }
    const newVek = generateVEK();
    let submitted = false;
    try {
      const wraps = [];
      for (const member of members.data) {
        assertCurrent();
        const memberId = member.user_id as string;
        const who = TeamVaultManager.who(names, memberId);
        const key = await this.identityKeys.keyFor(memberId, who, { kind: 'member' });
        const wrapped = wrapVEK(newVek, key);
        wraps.push({
          user_id: memberId,
          ephemeral_public_key_b64: wrapped.ephemeralPublicKeyB64,
          encrypted_vek_b64: wrapped.encryptedVekB64,
        });
      }
      assertCurrent();
      const rows = await rotationRows(db, teamVaultId, held.vault, newVek, wraps.length, assertCurrent);
      assertCurrent();
      submitted = true;
      const result = await db.rpc<{ key_version: number }>('rotate_team_vault_key', {
        p_vault_id: teamVaultId, p_expected_version: previousVersion, p_wraps: wraps, ...rows,
      });
      assertCurrent();
      if (result.error || result.data?.key_version !== previousVersion + 1) {
        console.warn('[team-vault] key rotation was not confirmed', { code: result.error?.code, status: result.status });
        if (result.error?.code === 'PGRST202') {
          submitted = false;
          throw new Error('The server needs an update before rotating a team vault key. No keys were changed.');
        }
        if (result.error?.hint === 'vault_rotation_disabled') {
          submitted = false;
          throw new Error('Team key rotation is paused. No keys were changed.');
        }
        if (result.error?.code === '40001') {
          throw new Error('The team vault changed during rotation. Reopen the vault and try again.');
        }
        if (result.error?.code === '54000') {
          submitted = false;
          throw new Error('The vault is too large to rotate safely in one transaction. No keys were changed.');
        }
        throw new Error('Could not confirm the vault key change. Reopen the vault before retrying.');
      }
      held.sync?.stop();
      held.vault.rekey(newVek);
      held.keyVersion = result.data.key_version;
      const sync = new TeamSyncService(this.authService);
      held.sync = sync;
      this.startTeamSync(sync, held.vault, newVek, teamVaultId, held.keyVersion);
      held.vault.setOnMutation((mutation) => sync.onMutation(mutation));
    } catch (err) {
      // A lost reply is ambiguous. Only a fresh open may decide which key to use.
      if (submitted && this.open.get(teamVaultId) === held) this.closeTeamVault(teamVaultId);
      throw err;
    } finally {
      newVek.fill(0);
    }
  }

  /** List members of a team vault. Returns snake_case keys matching the frontend TeamVaultMember type. */
  async listMembers(teamVaultId: string): Promise<TeamVaultMemberInfo[]> {
    const db = this.authService.getDb();

    // Fetch vault members
    const { data, error } = await db
      .from('team_vault_members')
      .select('user_id, role, created_at')
      .eq('team_vault_id', teamVaultId)
      .order('created_at');

    if (error || !data) {
      console.error('[team-vault] Failed to list members:', error?.message);
      return [];
    }
    if (data.length === 0) return [];

    // Resolve display names via the team_id → get_team_members_with_email RPC
    // (direct user_profiles queries are blocked by RLS)
    const { data: vault } = await db
      .from('team_vaults')
      .select('team_id')
      .eq('id', teamVaultId)
      .single();

    const profileMap = new Map<string, { display_name?: string; email?: string }>();

    if (vault?.team_id) {
      const { data: teamMembers } = await db
        .rpc('get_team_members_with_email', { p_team_id: vault.team_id });

      if (teamMembers) {
        for (const tm of teamMembers as Record<string, unknown>[]) {
          profileMap.set(tm.user_id as string, {
            display_name: tm.user_display_name as string | undefined,
            email: tm.user_email as string | undefined,
          });
        }
      }
    }

    return data.map((m: Record<string, unknown>) => {
      const profile = profileMap.get(m.user_id as string);
      return {
        user_id: m.user_id as string,
        role: m.role as 'admin' | 'editor' | 'viewer',
        user_display_name: profile?.display_name,
        user_email: profile?.email,
        created_at: m.created_at as string,
      };
    });
  }

  // ---------- Helpers ----------

  private getTeamVaultLocalPath(teamVaultId: string): string {
    const dataDir = getDataDir();
    return path.join(dataDir, 'team-vaults', `${teamVaultId}.conduit`);
  }

  private requireUserId(): string {
    const state = this.authService.getAuthState();
    if (!state.isAuthenticated || !state.user) {
      throw new Error('Not authenticated');
    }
    return state.user.id;
  }

  private async requireVaultAdmin(
    db: ConduitDb,
    teamVaultId: string,
    userId: string,
  ): Promise<void> {
    const { data } = await db
      .from('team_vault_members')
      .select('user_id, role')
      .eq('team_vault_id', teamVaultId)
      .eq('user_id', userId)
      .single();

    if (!data || data.role !== 'admin') {
      throw new Error('You must be a vault admin to perform this action');
    }
  }

  /** Require vault admin OR team admin role. */
  private async requireVaultOrTeamAdmin(
    db: ConduitDb,
    teamVaultId: string,
    userId: string,
  ): Promise<void> {
    // Check vault-level admin first
    const { data: vaultMember } = await db
      .from('team_vault_members')
      .select('user_id, role')
      .eq('team_vault_id', teamVaultId)
      .eq('user_id', userId)
      .single();

    if (vaultMember?.role === 'admin') return;

    // Fall back to team-level admin
    const { data: vault } = await db
      .from('team_vaults')
      .select('team_id')
      .eq('id', teamVaultId)
      .single();

    if (vault?.team_id) {
      const { data: teamMember } = await db
        .from('team_members')
        .select('role')
        .eq('team_id', vault.team_id as string)
        .eq('user_id', userId)
        .single();

      if (teamMember?.role === 'admin') return;
    }

    throw new Error('You must be a vault admin or team admin to rename this vault');
  }

  /** Rename a team vault (update name on the server). */
  async renameTeamVault(teamVaultId: string, newName: string): Promise<void> {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error('Vault name cannot be empty');
    if (trimmed.length > 100) throw new Error('Vault name must be 100 characters or fewer');

    const userId = this.requireUserId();
    const db = this.authService.getDb();

    await this.requireVaultOrTeamAdmin(db, teamVaultId, userId);

    const { error } = await db
      .from('team_vaults')
      .update({ name: trimmed })
      .eq('id', teamVaultId);

    if (error) throw new Error(`Failed to rename vault: ${error.message}`);
    const held = this.open.get(teamVaultId);
    if (held !== undefined) {
      held.name = trimmed;
      if (this.openVaults.get(teamVaultId) !== null) this.openVaults.rename(teamVaultId, trimmed);
    }
  }
}
