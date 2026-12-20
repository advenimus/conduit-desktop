import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';

const setMemory = (team: string, allowed: unknown): ApiRequest => ({
  kind: 'rpc', fn: 'set_team_agent_memory', args: { p_team_id: u(`team:${team}`), p_allowed: allowed },
});
const updTeam = (team: string, values: Record<string, unknown>): ApiRequest => ({
  kind: 'query', op: 'update', table: 'teams', values, filters: [{ column: 'id', op: 'eq', value: u(`team:${team}`) }], returning: true,
});
const selTeam = (team: string): ApiRequest => ({ kind: 'query', op: 'select', table: 'teams', filters: [{ column: 'id', op: 'eq', value: u(`team:${team}`) }] });
const teamLog = (w: World, team: string) => w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u(`team:${team}`) }]);

async function teamWorld(): Promise<World> {
  const w = await World.create();
  for (const name of ['owner', 'admin', 'member', 'outsider']) await w.mkUser(name, 'team');
  await w.mkTeam('acme', 'owner');
  await w.mkTeam('other', 'outsider');
  await w.addMember('acme', 'owner', 'admin');
  await w.addMember('acme', 'admin', 'admin');
  await w.addMember('acme', 'member', 'member');
  await w.addMember('other', 'outsider', 'admin');
  return w;
}

const allowedOf = async (w: World, who: string, team: string) => ((await w.ok(who, selTeam(team))) as Record<string, unknown>[])[0]?.agent_memory_allowed;

describe('the team switch "Agents can save team memories"', () => {
  it('a new team has it on, and every member can read that', async () => {
    const w = await teamWorld();
    expect(await allowedOf(w, 'member', 'acme')).toBe(true);
  });

  it('a team made before the switch reads null, which means on', async () => {
    const w = await teamWorld();
    await w.update('teams', { agent_memory_allowed: null }, [{ column: 'id', op: 'eq', value: u('team:acme') }]);
    expect(await allowedOf(w, 'member', 'acme')).toBeNull();
    await w.ok('admin', setMemory('acme', true));
    expect(await teamLog(w, 'acme')).toEqual([]);
    await w.ok('admin', setMemory('acme', false));
    expect(await allowedOf(w, 'member', 'acme')).toBe(false);
    expect((await teamLog(w, 'acme')).map((r) => r.action)).toEqual(['agent_memory_blocked']);
  });

  it('a team admin turns it off and on; members read the change', async () => {
    const w = await teamWorld();
    expect(await w.ok('admin', setMemory('acme', false))).toEqual({ team_id: u('team:acme'), agent_memory_allowed: false });
    expect(await allowedOf(w, 'member', 'acme')).toBe(false);
    expect(await w.ok('owner', setMemory('acme', true))).toEqual({ team_id: u('team:acme'), agent_memory_allowed: true });
    expect(await allowedOf(w, 'member', 'acme')).toBe(true);
  });

  it('a member, an admin of another team and a signed-out caller cannot change it', async () => {
    const w = await teamWorld();
    expect(await w.err('member', setMemory('acme', false))).toMatch(/^42501/);
    expect(await w.err('outsider', setMemory('acme', false))).toMatch(/^42501/);
    expect(await w.err('anon', setMemory('acme', false))).toMatch(/^28000/);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(true);
    expect(await teamLog(w, 'acme')).toEqual([]);
  });

  it('nobody changes it with a direct row update, not even the owner', async () => {
    const w = await teamWorld();
    for (const who of ['owner', 'admin', 'member']) {
      const res = await w.call(who, updTeam('acme', { agent_memory_allowed: false }));
      expect(res.body.error?.code ?? 'no rows').toMatch(/^(42501|no rows)$/);
    }
    expect(await w.err('owner', updTeam('acme', { agent_memory_allowed: false }))).toMatch(/^42501/);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(true);
    expect(((await w.ok('owner', updTeam('acme', { name: 'Renamed' }))) as unknown[]).length).toBe(1);
  });

  it('only a true or false answer is taken, for a team named', async () => {
    const w = await teamWorld();
    for (const bad of ['false', 0, null, undefined]) expect(await w.err('admin', setMemory('acme', bad))).toMatch(/^22023/);
    expect(await w.err('admin', { kind: 'rpc', fn: 'set_team_agent_memory', args: { p_allowed: false } })).toMatch(/^42501/);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(true);
  });

  it('each change writes exactly one team audit row with the admin who made it; the same value again writes none', async () => {
    const w = await teamWorld();
    await w.ok('admin', setMemory('acme', false));
    await w.ok('admin', setMemory('acme', false));
    await w.ok('owner', setMemory('acme', true));
    await w.ok('owner', setMemory('acme', true));
    const log = (await teamLog(w, 'acme')).map((r) => [r.action, r.actor_id, r.actor_email, r.target_type, r.target_id, r.target_name, r.team_vault_id]);
    expect(log).toEqual([
      ['agent_memory_blocked', u('admin'), 'admin@plan.test', 'team', u('team:acme'), 'acme', null],
      ['agent_memory_allowed', u('owner'), 'owner@plan.test', 'team', u('team:acme'), 'acme', null],
    ]);
  });

  it('leaves the agent trust setting alone, and agent trust leaves it alone', async () => {
    const w = await teamWorld();
    await w.ok('admin', setMemory('acme', false));
    const [row] = (await w.ok('member', selTeam('acme'))) as Record<string, unknown>[];
    expect(row).toMatchObject({ agent_memory_allowed: false, agent_trust_allowed: false });
    await w.ok('admin', { kind: 'rpc', fn: 'set_team_agent_trust', args: { p_team_id: u('team:acme'), p_allowed: true } });
    expect(await allowedOf(w, 'member', 'acme')).toBe(false);
  });
});

describe('who may write a team memory on the server', () => {
  const memoryEntry = (vault: string): ApiRequest => ({
    kind: 'rpc',
    fn: 'upsert_vault_entry_versioned',
    args: { p_key_version: 1, p_id: u('entry:m1'), p_vault_id: u(`tv:${vault}`), p_name: 'Memory', p_entry_type: 'document', p_folder_id: null, p_updated_by: null },
  });

  it("a vault viewer's memory entry is refused; an editor's and an admin's are taken", async () => {
    const w = await teamWorld();
    await w.mkUser('editor', 'team');
    await w.addMember('acme', 'editor', 'member');
    await w.mkVault('acme', 'ops', 'owner');
    await w.addVaultMember('ops', 'owner', 'admin');
    await w.addVaultMember('ops', 'editor', 'editor');
    await w.addVaultMember('ops', 'member', 'viewer');
    expect(await w.err('member', memoryEntry('ops'))).toMatch(/^42501/);
    expect(await w.rows('vault_entries')).toEqual([]);
    await w.ok('editor', memoryEntry('ops'));
    await w.ok('owner', memoryEntry('ops'));
    expect((await w.rows('vault_entries')).map((e) => e.version)).toEqual([2]);
  });
});
