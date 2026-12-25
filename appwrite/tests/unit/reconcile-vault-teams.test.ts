import { AppwriteException } from 'node-appwrite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcileVaultTeams } from '../../scripts/lib/vault-teams.ts';
import type { ApiRequest } from '../../src/api/handler.ts';
import { ConduitDb } from '../../src/client/index.ts';
import { World, u } from './harness.ts';
import { del } from './requests.ts';

const office = u('tv:office');
const lab = u('tv:lab');

describe('the one-time repair of every vault team', () => {
  let w: World;
  let lines: string[];

  const run = (apply: boolean) => {
    const db = new ConduitDb(async (body) => {
      const { status, body: answer } = await w.call('service', JSON.parse(body) as ApiRequest);
      return { status, body: JSON.stringify(answer) };
    });
    return reconcileVaultTeams({ db, teams: w.teams.service, apply, log: (line) => void lines.push(line) });
  };

  beforeEach(async () => {
    lines = [];
    w = await World.create();
    for (const who of ['admin', 'editor', 'outsider', 'gone']) await w.mkUser(who, 'team');
    await w.mkTeam('company', 'admin');
    await w.addMember('company', 'admin', 'admin');
    await w.addMember('company', 'editor');
    for (const name of ['office', 'lab']) {
      await w.mkVault('company', name, 'admin');
      await w.addVaultMember(name, 'admin', 'admin');
      await w.addVaultMember(name, 'editor', 'editor');
      w.teams.join(u(`tv:${name}`), u('outsider'), ['owner']);
    }
  });

  it('only reports without --apply', async () => {
    const before = structuredClone([w.teams.readers(office), w.teams.readers(lab)]);
    expect(await run(false)).toEqual({ vaults: 2, wrong: 2, repaired: 0, failed: 0 });
    expect([w.teams.readers(office), w.teams.readers(lab)]).toEqual(before);
    expect(lines.join('\n')).toContain(u('outsider'));
    expect(lines.join('\n')).not.toContain('@');
  });

  it('repairs every vault with --apply, and a second run finds nothing', async () => {
    expect(await run(true)).toEqual({ vaults: 2, wrong: 2, repaired: 2, failed: 0 });
    const right = { [u('admin')]: 'admin', [u('editor')]: 'editor' };
    expect([w.teams.readers(office), w.teams.readers(lab)]).toEqual([right, right]);
    expect(await run(false)).toEqual({ vaults: 2, wrong: 0, repaired: 0, failed: 0 });
  });

  it('goes on after a vault it could not repair, and counts it', async () => {
    vi.spyOn(w.fx, 'syncVaultMembership').mockRejectedValueOnce(new Error('no answer'));
    expect(await run(true)).toEqual({ vaults: 2, wrong: 2, repaired: 1, failed: 1 });
    expect(lines.join('\n')).toContain('vault_membership_sync_failed');
  });

  it('does not report an account that was deleted, which Appwrite still lists', async () => {
    await run(true);
    await w.addMember('company', 'gone');
    await w.addVaultMember('office', 'gone', 'editor');
    w.users.delete(u('gone'));
    await w.ok('service', del('team_members', [['user_id', u('gone')]]));
    lines = [];
    expect(await run(false)).toEqual({ vaults: 2, wrong: 0, repaired: 0, failed: 0 });
    expect(lines).toEqual([]);
  });

  it('counts the owner of a team that ended as a member of the vaults they were in', async () => {
    await run(true);
    await w.ok('service', del('team_members', [['team_id', u('team:company')]]));
    lines = [];
    expect(await run(false)).toEqual({ vaults: 2, wrong: 0, repaired: 0, failed: 0 });
    expect(w.teams.readers(office)).toEqual({ [u('admin')]: 'admin' });
  });

  it('reports a vault without a team, a wrong role and a missing member', async () => {
    await run(true);
    vi.spyOn(w.teams.service, 'listMemberships').mockImplementation((async ({ teamId }: { teamId: string }) => {
      if (teamId === lab) throw new AppwriteException('no team', 404, 'team_not_found');
      return { total: 1, memberships: [{ $id: 'm', userId: u('editor'), roles: ['admin'], confirm: true }] };
    }) as never);
    lines = [];
    expect(await run(false)).toMatchObject({ wrong: 2 });
    expect(lines.sort()).toEqual([`${lab} has no Appwrite team`, `${office} wrong role: ${u('editor')}; missing: ${u('admin')}`].sort());
  });
});
