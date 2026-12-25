import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stackDir } from '../../scripts/setup-local.ts';
import bcrypt from 'bcryptjs';
import { AppwriteException, Client, Teams, Users } from 'node-appwrite';
import { ConduitDb } from '../../src/client/index.ts';
import { directFiles, functionTransport } from '../../src/client/appwrite-transport.ts';

// Live tests run against the local Appwrite stack. Settings come from the env file the deploy step
// writes (CONDUIT_APPWRITE_ENV, default <stack folder>/conduit-dev.env, see scripts/setup-local.ts).

function loadEnv(): Record<string, string> {
  const file = process.env.CONDUIT_APPWRITE_ENV ?? join(stackDir(), 'conduit-dev.env');
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

export const ENV = loadEnv();
export const adminClient = () => new Client().setEndpoint(ENV.APPWRITE_ENDPOINT!).setProject(ENV.APPWRITE_PROJECT_ID!).setKey(ENV.APPWRITE_API_KEY!);
export const service = () => new ConduitDb(functionTransport(adminClient(), { serviceSecret: ENV.CONDUIT_SERVICE_SECRET }));

export interface TestUser {
  id: string;
  email: string;
  password: string;
  session: string;
  db: ConduitDb;
  client: Client;
}

const created: string[] = [];

export async function makeUser(label: string, tier: 'free' | 'pro' | 'team' = 'free'): Promise<TestUser> {
  const id = randomUUID();
  const email = `live-${label}-${id.slice(0, 8)}@example.com`;
  const password = `pw-${randomUUID()}`;
  const users = new Users(adminClient());
  // Bcrypt plus a server-made session, the same path imported accounts take, and it keeps these tests off password hashing.
  await users.createBcryptUser({ userId: id, email, password: bcrypt.hashSync(password, 4), name: label });
  created.push(id);
  const session = await users.createSession({ userId: id });
  const client = new Client().setEndpoint(ENV.APPWRITE_ENDPOINT!).setProject(ENV.APPWRITE_PROJECT_ID!).setSession(session.secret);
  // The users.*.create event writes the profile asynchronously; wait for it, then set the plan.
  const svc = service();
  for (let i = 0; i < 60; i++) {
    const { data } = await svc.from('user_profiles').select('id').eq('id', id).maybeSingle();
    if (data) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (tier !== 'free') {
    const { data: t } = await svc.from('tiers').select('id').eq('name', tier).single();
    const { error } = await svc.from('user_profiles').update({ tier_id: t.id }).eq('id', id);
    if (error) throw new Error(error.message);
  }
  return { id, email, password, session: session.secret, db: new ConduitDb(functionTransport(client), directFiles(client)), client };
}

const madeTeams: string[] = [];
const madeVaultKeys: string[] = [];

/** A new ID for a team, which goes with its vaults when the file is done, passed or failed. */
export function teamToRemove(): string {
  const id = randomUUID();
  madeTeams.push(id);
  return id;
}

/** The same for a personal vault, whose owner row outlives the account. */
export function vaultKeyToRemove(): string {
  const key = randomUUID();
  madeVaultKeys.push(key);
  return key;
}

const must = ({ error }: { error: { message: string } | null }): void => {
  if (error) throw new Error(error.message);
};

async function removeTeam(id: string): Promise<void> {
  const svc = service();
  const teams = new Teams(adminClient());
  const vaults = await svc.from<{ id: string }[]>('team_vaults').select('id').eq('team_id', id);
  must(vaults);
  // One by one, because one transaction does not hold a team with many vaults.
  for (const vault of vaults.data ?? []) {
    must(await svc.from('team_vaults').delete().eq('id', vault.id));
    await teams.delete({ teamId: vault.id }).catch((e: unknown) => {
      if (!(e instanceof AppwriteException && e.code === 404)) throw e;
    });
  }
  must(await svc.from('teams').delete().eq('id', id));
}

export async function cleanup(): Promise<void> {
  try {
    for (const id of madeTeams.splice(0)) await removeTeam(id);
  } finally {
    await cleanupUsers();
    const keys = madeVaultKeys.splice(0);
    if (keys.length) must(await service().from('personal_vault_owners').delete().in('vault_key', keys));
  }
}

export async function cleanupUsers(): Promise<void> {
  const users = new Users(adminClient());
  for (const id of created.splice(0)) await users.delete({ userId: id }).catch(() => undefined);
}
