import { beforeEach, describe, expect, it, vi } from 'vitest';
import { finishDeletedAccounts } from '../../scripts/lib/deleted-accounts.ts';
import { nightly, userCreated } from '../../src/api/jobs.ts';
import { TABLES } from '../../src/schema/tables.ts';
import { NO_ACCOUNT } from '../../src/schema/types.ts';
import { World, u } from './harness.ts';

const GONE = ['owner', 'member', 'one', 'two', 'three', 'four', 'five'];

describe('finishing the clean-up of deleted accounts by hand', () => {
  let w: World;
  let lines: string[];

  const run = (apply: boolean) =>
    finishDeletedAccounts({ deps: { store: w.store, files: w.files, directory: w.directory, effects: w.fx }, apply, log: (line) => void lines.push(line) });
  const everything = () => Promise.all(TABLES.map((spec) => w.store.list(spec, [])));

  beforeEach(async () => {
    lines = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    w = await World.create();
    for (const who of [...GONE, 'admin']) await w.mkUser(who, 'team');
    await w.mkTeam('company', 'owner');
    await w.mkTeam('ended', 'owner', 5, null);
    for (const who of ['owner', 'admin', 'member']) await w.addMember('company', who, who === 'member' ? 'member' : 'admin');
    for (const name of ['office', 'lab']) {
      await w.mkVault('company', name, 'admin');
      await w.addVaultMember(name, 'admin', 'admin');
      await w.addVaultMember(name, 'member', 'editor');
    }
    for (const who of GONE) w.users.delete(u(who));
  });

  it('only reports without --apply: per ID what it has, no names and no addresses', async () => {
    const before = await everything();
    expect(await run(false)).toEqual({ gone: 7, unsure: 0, cleaned: 0, failed: 0, reused: 0, toCheck: 0, noProfile: 0 });
    expect(await everything()).toEqual(before);
    expect(lines).toContain(`${u('member')}: 2 vaults, 1 seats, 0 owned teams, 0 of them with a plan, 0 to be deleted, 0 cloud files`);
    expect(lines).toContain(`${u('owner')}: 0 vaults, 1 seats, 2 owned teams, 1 of them with a plan, 1 to be deleted, 0 cloud files`);
    expect(lines.slice(7)).toEqual(['user_profiles: 7 rows', 'teams: 2 rows', 'team_members: 2 rows', 'team_vault_members: 2 rows']);
    expect(lines.slice(0, 7).join('\n')).not.toMatch(/@|company|member/);
  });

  it('cleans up after all of them with --apply, and a second run finds none', async () => {
    expect(await run(true)).toEqual({ gone: 7, unsure: 0, cleaned: 7, failed: 0, reused: 0, toCheck: 0, noProfile: 0 });
    expect((await w.rows('user_profiles')).map((p) => p.id)).toEqual([u('admin')]);
    expect(await w.rows('teams')).toMatchObject([{ id: u('team:company'), owner_id: NO_ACCOUNT }]);
    lines = [];
    expect(await run(false)).toEqual({ gone: 0, unsure: 0, cleaned: 0, failed: 0, reused: 0, toCheck: 0, noProfile: 0 });
    expect(lines).toEqual([]);
  });

  it('finds an account by any row that names it, and leaves the rows that only say who did something', async () => {
    const left = u('left');
    w.users.set(left, 'left@plan.test');
    await w.insert('user_public_keys', { user_id: left, device_id: 'd', public_key_b64: 'pk' });
    await w.insert('user_key_backups', { user_id: left, encrypted_private_key_b64: 'k', kdf_salt_b64: 's' });
    await w.insert('personal_vault_owners', { vault_key: u('home'), owner_id: left });
    w.users.set(u('writer'), 'writer@plan.test');
    await w.insert('vault_audit_log', { team_id: u('team:company'), actor_id: u('writer'), actor_email: '', action: 'vault_access' });
    w.users.delete(left);
    w.users.delete(u('writer'));
    expect(await run(false)).toMatchObject({ gone: 8 });
    expect(lines).toEqual(expect.arrayContaining(['user_public_keys: 1 rows', 'user_key_backups: 1 rows', 'personal_vault_owners: 1 rows']));
    expect(lines.join('\n')).not.toContain(u('writer'));
    expect(await run(true)).toMatchObject({ gone: 8, cleaned: 8 });
    expect(await w.rows('user_public_keys')).toEqual([]);
    expect(await w.row('personal_vault_owners', { vault_key: u('home') })).toMatchObject({ owner_id: null });
    expect(await w.rows('vault_audit_log')).toHaveLength(1);
    lines = [];
    expect(await run(false)).toMatchObject({ gone: 0 });
    expect(lines).toEqual([]);
  });

  it('goes on after an account it could not finish, and counts it', async () => {
    vi.spyOn(w.store, 'commit').mockRejectedValueOnce(new Error('connection lost'));
    expect(await run(true)).toEqual({ gone: 7, unsure: 0, cleaned: 6, failed: 1, reused: 0, toCheck: 0, noProfile: 0 });
    expect(await run(false)).toMatchObject({ gone: 1 });
  });

  it('touches nothing when Appwrite lists no account at all', async () => {
    w.users.clear();
    const before = await everything();
    expect(await run(true)).toEqual({ gone: 0, unsure: 8, cleaned: 0, failed: 0, reused: 0, toCheck: 0, noProfile: 0 });
    expect(await everything()).toEqual(before);
  });

  describe('new accounts that the nightly run would block', () => {
    const AFTER_THE_MOVE = '2026-12-01T12:00:00.000Z';
    const older = (table: string, column: string, created: string, who: string) =>
      w.update(table, { [created]: '2026-11-30T12:00:00.000Z' }, [{ column, op: 'eq', value: u(who) }]);

    beforeEach(async () => {
      for (const who of ['member', 'one']) {
        w.users.set(u(who), `${who}@plan.test`);
        w.made.set(u(who), Date.parse(AFTER_THE_MOVE));
        await older('user_profiles', 'id', 'created_at', who);
      }
      await older('team_members', 'user_id', 'joined_at', 'member');
      await older('team_vault_members', 'user_id', 'created_at', 'member');
    });

    it.each([false, true])('are listed by ID with the teams and vaults of the older records, and none is blocked (--apply: %s)', async (apply) => {
      w.made.set(u('admin'), Date.parse('2026-10-17T00:00:00.000Z'));
      expect(await run(apply)).toMatchObject({ gone: 5, reused: 2 });
      const vaults = (await w.rows('team_vault_members')).filter((m) => m.user_id === u('member')).map((m) => String(m.team_vault_id));
      const line = lines.find((l) => l.startsWith(u('member')))!;
      expect(line).toMatch(/new account.*would be blocked/);
      for (const id of [u('team:company'), ...vaults]) expect(line).toContain(id);
      expect(vaults).toHaveLength(2);
      expect(lines.find((l) => l.startsWith(u('one')))).toMatch(/Teams: none\. Vaults: none\./);
      expect(lines.join('\n')).not.toMatch(/@/);
      expect(w.blocked).toEqual([]);
    });

    it('are listed also when they only have no profile, and get none here', async () => {
      w.users.set(u('unfinished'), 'unfinished@plan.test');
      w.made.set(u('unfinished'), Date.parse(AFTER_THE_MOVE));
      expect(await run(true)).toMatchObject({ reused: 2, noProfile: 1 });
      expect(lines.filter((l) => l.includes(u('unfinished')))).toEqual([expect.stringMatching(/without a profile/)]);
      expect(await w.row('user_profiles', { id: u('unfinished') })).toBeNull();
    });

    it('are the ones the nightly run blocks', async () => {
      await w.update('user_profiles', { created_at: AFTER_THE_MOVE }, [{ column: 'id', op: 'eq', value: u('member') }]);
      expect(await run(false)).toMatchObject({ reused: 1 });
      w.clock = Date.parse(AFTER_THE_MOVE);
      await nightly({ store: w.store, files: w.files, directory: w.directory, effects: w.fx, now: () => w.clock });
      expect(w.blocked).toEqual([u('one')]);
    });

    it('are listed apart from the ones with a profile of their own, which stay and are checked once by hand', async () => {
      w.clock = Date.parse(AFTER_THE_MOVE);
      const deps = { store: w.store, files: w.files, directory: w.directory, effects: w.fx, now: () => w.clock };
      const account = (who: string) => {
        w.users.set(u(who), `${who}@plan.test`);
        w.made.set(u(who), w.clock);
        return { $id: u(who), $createdAt: w.nowIso, email: `${who}@plan.test` };
      };
      account('kept');
      await w.insert('user_profiles', { id: u('kept') });
      await userCreated(deps, account('successor'));
      await userCreated(deps, account('ordinary'));
      for (const who of ['kept', 'successor', 'ordinary']) await w.mkTeam(`${who} team`, who);
      for (const who of ['kept', 'successor']) await older('teams', 'owner_id', 'created_at', who);

      expect(await run(false)).toMatchObject({ reused: 2, toCheck: 2 });
      for (const who of ['kept', 'successor']) {
        const about = lines.filter((l) => l.startsWith(u(who)));
        expect(about).toHaveLength(1);
        expect(about[0]).toMatch(/nightly run leaves it alone.*check once/);
        expect(about[0]).toContain(`Teams: ${u(`team:${who} team`)}. Vaults: none.`);
      }
      expect(lines.join('\n')).not.toContain(u('ordinary'));
      expect(await nightly(deps)).toMatchObject({ accounts_blocked: 2 });
      expect([...w.blocked].sort()).toEqual([u('member'), u('one')].sort());
    });

    it('come with a line that says so when they are too many for one night', async () => {
      for (const who of ['two', 'three', 'four', 'five']) {
        w.users.set(u(who), `${who}@plan.test`);
        w.made.set(u(who), Date.parse(AFTER_THE_MOVE));
        await older('user_profiles', 'id', 'created_at', who);
      }
      expect(await run(false)).toMatchObject({ reused: 6 });
      expect(lines.some((l) => /6 are too many for one night/.test(l))).toBe(true);
    });
  });
});
