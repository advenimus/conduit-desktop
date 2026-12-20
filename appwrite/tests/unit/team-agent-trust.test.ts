import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';

const setTrust = (team: string, allowed: unknown): ApiRequest => ({
  kind: 'rpc', fn: 'set_team_agent_trust', args: { p_team_id: u(`team:${team}`), p_allowed: allowed },
});
const updTeam = (team: string, values: Record<string, unknown>): ApiRequest => ({
  kind: 'query', op: 'update', table: 'teams', values, filters: [{ column: 'id', op: 'eq', value: u(`team:${team}`) }], returning: true,
});
const selTeam = (team: string): ApiRequest => ({ kind: 'query', op: 'select', table: 'teams', filters: [{ column: 'id', op: 'eq', value: u(`team:${team}`) }] });

async function teamWorld(): Promise<World> {
  const w = await World.create();
  await w.mkUser('owner', 'team');
  await w.mkUser('admin', 'team');
  await w.mkUser('member', 'team');
  await w.mkUser('outsider', 'team');
  await w.mkTeam('acme', 'owner');
  await w.mkTeam('other', 'outsider');
  await w.addMember('acme', 'owner', 'admin');
  await w.addMember('acme', 'admin', 'admin');
  await w.addMember('acme', 'member', 'member');
  await w.addMember('other', 'outsider', 'admin');
  return w;
}

const allowedOf = async (w: World, who: string, team: string) => ((await w.ok(who, selTeam(team))) as Record<string, unknown>[])[0]?.agent_trust_allowed;

describe('team admin control of agent trust', () => {
  it('a new team does not allow agent trust, and every member can read that', async () => {
    const w = await teamWorld();
    expect(await allowedOf(w, 'member', 'acme')).toBe(false);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(false);
  });

  it('a team admin turns agent trust on and off; members read the change', async () => {
    const w = await teamWorld();
    expect(await w.ok('admin', setTrust('acme', true))).toEqual({ team_id: u('team:acme'), agent_trust_allowed: true });
    expect(await allowedOf(w, 'member', 'acme')).toBe(true);
    expect(await w.ok('owner', setTrust('acme', false))).toEqual({ team_id: u('team:acme'), agent_trust_allowed: false });
    expect(await allowedOf(w, 'member', 'acme')).toBe(false);
  });

  it('a member, an admin of another team and a signed-out caller cannot change it', async () => {
    const w = await teamWorld();
    expect(await w.err('member', setTrust('acme', true))).toMatch(/^42501/);
    expect(await w.err('outsider', setTrust('acme', true))).toMatch(/^42501/);
    expect(await w.err('anon', setTrust('acme', true))).toMatch(/^28000/);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(false);
  });

  it('nobody changes it with a direct row update, not even the owner', async () => {
    const w = await teamWorld();
    for (const who of ['owner', 'admin', 'member']) {
      const res = await w.call(who, updTeam('acme', { agent_trust_allowed: true }));
      expect(res.body.error?.code ?? 'no rows').toMatch(/^(42501|no rows)$/);
    }
    expect(await w.err('owner', updTeam('acme', { agent_trust_allowed: true }))).toMatch(/^42501/);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(false);
    expect(((await w.ok('owner', updTeam('acme', { name: 'Renamed' }))) as unknown[]).length).toBe(1);
  });

  it('only a true or false answer is taken', async () => {
    const w = await teamWorld();
    for (const bad of ['true', 1, null, undefined]) expect(await w.err('admin', setTrust('acme', bad))).toMatch(/^22023/);
    expect(await w.err('admin', { kind: 'rpc', fn: 'set_team_agent_trust', args: { p_allowed: true } })).toMatch(/^42501/);
    expect(await allowedOf(w, 'admin', 'acme')).toBe(false);
  });

  it('a team made before the setting existed reads as not allowed and can still be renamed and changed', async () => {
    const w = await teamWorld();
    await w.update('teams', { agent_trust_allowed: null }, [{ column: 'id', op: 'eq', value: u('team:acme') }]);
    expect(await allowedOf(w, 'member', 'acme')).toBeNull();
    expect(((await w.ok('owner', updTeam('acme', { name: 'Renamed' }))) as unknown[]).length).toBe(1);
    await w.update('teams', { max_seats: 9 }, [{ column: 'id', op: 'eq', value: u('team:acme') }]);
    await w.ok('admin', setTrust('acme', false));
    expect(await w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u('team:acme') }])).toEqual([]);
    await w.ok('admin', setTrust('acme', true));
    expect(await allowedOf(w, 'member', 'acme')).toBe(true);
  });

  it('each change goes to the team audit log with the admin who made it; setting the same value again logs nothing', async () => {
    const w = await teamWorld();
    await w.ok('admin', setTrust('acme', true));
    await w.ok('admin', setTrust('acme', true));
    await w.ok('owner', setTrust('acme', false));
    const log = (await w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u('team:acme') }]))
      .map((r) => [r.action, r.actor_id, r.actor_email, r.target_type, r.target_id, r.team_vault_id]);
    expect(log).toEqual([
      ['agent_trust_allowed', u('admin'), 'admin@plan.test', 'team', u('team:acme'), null],
      ['agent_trust_blocked', u('owner'), 'owner@plan.test', 'team', u('team:acme'), null],
    ]);
  });

  it('a switch change is logged only by the switch functions; members still log their own trust grants', async () => {
    const w = await teamWorld();
    const audit = (who: string, action: string): ApiRequest => ({
      kind: 'query', op: 'insert', table: 'vault_audit_log',
      rows: { team_id: u('team:acme'), actor_id: u(who), actor_email: `${who}@plan.test`, action, target_type: 'team', target_id: u('team:acme') },
    });
    for (const action of ['agent_trust_allowed', 'agent_trust_blocked', 'agent_memory_allowed', 'agent_memory_blocked']) {
      for (const who of ['member', 'admin']) expect(await w.err(who, audit(who, action))).toMatch(/^42501/);
    }
    await w.ok('admin', setTrust('acme', true));
    await w.ok('member', audit('member', 'vault_trust_granted'));
    await w.ok('member', audit('member', 'vault_trust_removed'));
    expect((await w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u('team:acme') }])).map((r) => r.action))
      .toEqual(['agent_trust_allowed', 'vault_trust_granted', 'vault_trust_removed']);
  });

  it('a trust grant is logged only while the team allows agent trust; removing trust is always logged', async () => {
    const w = await teamWorld();
    const audit = (who: string, action: string, team = 'acme'): ApiRequest => ({
      kind: 'query', op: 'insert', table: 'vault_audit_log',
      rows: { team_id: u(`team:${team}`), actor_id: u(who), actor_email: `${who}@plan.test`, action, target_type: 'team_vault', target_id: u('tv:1') },
    });
    const actions = async () => (await w.rows('vault_audit_log', [{ column: 'action', op: 'in', value: ['vault_trust_granted', 'vault_trust_removed'] }])).map((r) => r.action);
    expect(await w.err('member', audit('member', 'vault_trust_granted'))).toMatch(/^42501/);
    await w.update('teams', { agent_trust_allowed: null }, [{ column: 'id', op: 'eq', value: u('team:acme') }]);
    expect(await w.err('admin', audit('admin', 'vault_trust_granted'))).toMatch(/^42501/);
    await w.ok('member', audit('member', 'vault_trust_removed'));
    expect(await actions()).toEqual(['vault_trust_removed']);
    await w.ok('admin', setTrust('acme', true));
    await w.ok('member', audit('member', 'vault_trust_granted'));
    expect(await w.err('outsider', audit('outsider', 'vault_trust_granted'))).toMatch(/^42501/);
    await w.ok('admin', setTrust('acme', false));
    expect(await w.err('member', audit('member', 'vault_trust_granted'))).toMatch(/^42501/);
    await w.ok('member', audit('member', 'vault_trust_removed'));
    expect(await actions()).toEqual(['vault_trust_removed', 'vault_trust_granted', 'vault_trust_removed']);
  });
});
