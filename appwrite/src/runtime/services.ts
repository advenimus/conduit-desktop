import { AppwriteException, type Client, type Models, Query, Storage, Teams, Users } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import type { Directory } from '../api/context.ts';
import { type FileStore, STAGING_BUCKET } from '../api/storage.ts';

export class AppwriteFiles implements FileStore {
  private readonly storage: Storage;
  private readonly client: Client;

  constructor(client: Client) {
    this.storage = new Storage(client);
    this.client = client;
  }

  async put(bucket: string, fileId: string, name: string, bytes: Buffer): Promise<void> {
    await this.storage.createFile({ bucketId: bucket, fileId, file: InputFile.fromBuffer(bytes, name.split('/').pop() || 'file') });
  }

  // Plain HTTP, because the SDK parses a JSON file into an object instead of returning its bytes.
  async get(bucket: string, fileId: string): Promise<Buffer | null> {
    const { endpoint, project, key } = this.client.config as { endpoint: string; project: string; key: string };
    const res = await fetch(`${endpoint}/storage/buckets/${encodeURIComponent(bucket)}/files/${encodeURIComponent(fileId)}/download`, {
      headers: { 'X-Appwrite-Project': project, 'X-Appwrite-Key': key },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`file download ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async staged(fileId: string): Promise<{ bytes: Buffer; owner: string | null } | null> {
    let file;
    try {
      file = await this.storage.getFile({ bucketId: STAGING_BUCKET, fileId });
    } catch (e) {
      if (e instanceof AppwriteException && e.code === 404) return null;
      throw e;
    }
    // Appwrite gives the creating user read/update/delete on a file made without explicit permissions.
    const owner = file.$permissions.map((p) => /^delete\("user:([^"]+)"\)$/.exec(p)?.[1]).find(Boolean) ?? null;
    const bytes = await this.get(STAGING_BUCKET, fileId);
    return bytes ? { bytes, owner } : null;
  }

  async allowRead(bucket: string, fileId: string, userId: string): Promise<void> {
    const file = await this.storage.getFile({ bucketId: bucket, fileId });
    const want = `read("user:${userId}")`;
    if (file.$permissions.includes(want)) return;
    await this.storage.updateFile({ bucketId: bucket, fileId, permissions: [...file.$permissions, want] });
  }

  async delete(bucket: string, fileId: string): Promise<void> {
    try {
      await this.storage.deleteFile({ bucketId: bucket, fileId });
    } catch (e) {
      if (!(e instanceof AppwriteException && e.code === 404)) throw e;
    }
  }
}

export class AppwriteDirectory implements Directory {
  private readonly users: Users;
  private readonly cache = new Map<string, string | null>();

  constructor(client: Client) {
    this.users = new Users(client);
  }

  async exists(userId: string): Promise<boolean> {
    return (await this.emails([userId])).has(userId);
  }

  async emails(userIds: readonly string[]): Promise<Map<string, string>> {
    const missing = [...new Set(userIds)].filter((id) => !this.cache.has(id));
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      const found = await this.users.list({ queries: [Query.equal('$id', chunk), Query.limit(100)], total: false });
      for (const id of chunk) this.cache.set(id, null);
      for (const user of found.users) this.cache.set(user.$id, user.email);
    }
    const out = new Map<string, string>();
    for (const id of userIds) {
      const email = this.cache.get(id);
      if (email !== null && email !== undefined) out.set(id, email);
    }
    return out;
  }

  async isGone(userId: string): Promise<boolean> {
    try {
      await this.users.get({ userId });
      return false;
    } catch (e) {
      if (e instanceof AppwriteException && e.type === 'user_not_found') return true;
      throw e;
    }
  }

  openSince(time: string): Promise<Models.User[]> {
    return openAccountsSince(this.users, time);
  }
}

const ACCOUNT_PAGE = 100;

export async function openAccountsSince(users: Pick<Users, 'list'>, time: string): Promise<Models.User[]> {
  const all: Models.User[] = [];
  for (;;) {
    const last = all.at(-1);
    const page = await users.list({
      queries: [Query.greaterThanEqual('$createdAt', time), Query.equal('status', [true]), Query.limit(ACCOUNT_PAGE), ...(last ? [Query.cursorAfter(last.$id)] : [])],
      total: false,
    });
    all.push(...page.users);
    if (page.users.length < ACCOUNT_PAGE) return all;
  }
}

/** Blocked first, so it cannot sign in again while its sessions go. */
export async function blockAccount(users: Pick<Users, 'updateStatus' | 'deleteSessions'>, userId: string): Promise<void> {
  await users.updateStatus({ userId, status: false });
  await users.deleteSessions({ userId });
}

/** Every Appwrite team that holds this account. None for an account that is gone. */
export async function teamsOfUser(users: Pick<Users, 'listMemberships'>, userId: string): Promise<string[]> {
  const all: string[] = [];
  try {
    for (;;) {
      // This list knows no cursor. The large page keeps it to one read, so a change meanwhile moves no row past it.
      const { memberships } = await users.listMemberships({ userId, queries: [Query.limit(ACCOUNT_TEAMS_PAGE), Query.offset(all.length)], total: false });
      all.push(...memberships.map((m) => m.teamId));
      if (memberships.length < ACCOUNT_TEAMS_PAGE) return all;
    }
  } catch (e) {
    if (e instanceof AppwriteException && e.type === 'user_not_found') return [];
    throw e;
  }
}

export type VaultTeams = Pick<Teams, 'create' | 'listMemberships' | 'createMembership' | 'updateMembership' | 'deleteMembership'>;

const MEMBERSHIP_PAGE = 100;
const ACCOUNT_TEAMS_PAGE = 5000;
const MAX_SYNC_PASSES = 5;

/** Another request may change the same team, so a 404 or 409 means look again. Returns its type. */
async function outrun(change: Promise<unknown>): Promise<string | null> {
  try {
    await change;
    return null;
  } catch (e) {
    if (e instanceof AppwriteException && (e.code === 404 || e.code === 409)) return e.type;
    throw e;
  }
}

export async function vaultTeamMemberships(teams: VaultTeams, teamId: string): Promise<Models.Membership[]> {
  const all: Models.Membership[] = [];
  for (;;) {
    const last = all.at(-1);
    const { memberships } = await teams.listMemberships({ teamId, queries: [Query.limit(MEMBERSHIP_PAGE), ...(last ? [Query.cursorAfter(last.$id)] : [])] });
    all.push(...memberships);
    if (memberships.length < MEMBERSHIP_PAGE) return all;
  }
}

/** What stands between an Appwrite team and the members it should hold (user ID to role). */
export function vaultTeamChanges(current: readonly Models.Membership[], wanted: ReadonlyMap<string, string>) {
  const kept = current.filter((m) => m.confirm && wanted.has(m.userId));
  return {
    others: current.filter((m) => !kept.includes(m)),
    changed: kept.filter((m) => m.roles.join(',') !== wanted.get(m.userId)),
    missing: [...wanted].filter(([userId]) => !kept.some((m) => m.userId === userId)),
  };
}

/**
 * Each team vault has an Appwrite team with the same ID, so Realtime only reaches its members.
 * The whole team is compared with the vault's members, so it holds nobody else, whoever made it.
 * Says whether it had to change anything.
 */
export async function syncVaultTeam(teams: VaultTeams, teamId: string, members: () => Promise<ReadonlyMap<string, string>>): Promise<boolean> {
  let changedAny = false;
  const deleted = new Set<string>();
  const settle = async (userId: string, run: Promise<unknown>) => {
    const outcome = await outrun(run);
    if (outcome === 'user_not_found') deleted.add(userId);
    if (outcome === null) changedAny = true;
  };
  for (let pass = 0; pass < MAX_SYNC_PASSES; pass++) {
    let current: Models.Membership[];
    try {
      current = await vaultTeamMemberships(teams, teamId);
    } catch (e) {
      if (!(e instanceof AppwriteException && e.type === 'team_not_found')) throw e;
      await outrun(teams.create({ teamId, name: `vault ${teamId}`, roles: ['admin', 'editor', 'viewer'] }));
      continue;
    }
    // Read after the list, so a member another request has just added is not taken for a stranger.
    const wanted = new Map([...(await members())].filter(([userId]) => !deleted.has(userId)));
    const { others, changed, missing } = vaultTeamChanges(current.filter((m) => !deleted.has(m.userId)), wanted);
    if (others.length + changed.length + missing.length === 0) return changedAny;
    for (const m of others) await settle(m.userId, teams.deleteMembership({ teamId, membershipId: m.$id }));
    for (const m of changed) await settle(m.userId, teams.updateMembership({ teamId, membershipId: m.$id, roles: [wanted.get(m.userId)!] }));
    for (const [userId, role] of missing) await settle(userId, teams.createMembership({ teamId, userId, roles: [role] }));
  }
  throw new Error('The vault team kept changing during its sync.');
}
