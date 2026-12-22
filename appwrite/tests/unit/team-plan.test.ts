import { beforeEach, describe, expect, it } from 'vitest';
import { teamsSharingAPlan } from '../../scripts/lib/team-plans.ts';
import type { ApiRequest } from '../../src/api/handler.ts';
import { ConduitDb } from '../../src/client/index.ts';
import { World, u } from './harness.ts';
import { affected, ins, upd } from './requests.ts';

const first = u('team:first');
const second = u('team:second');
const plan = 'sub_paid';
const taken = '23505 duplicate key value violates unique constraint "teams_stripe_subscription_id_key"';

const newTeam = (name: string, sub: string | null): ApiRequest =>
  ins('teams', { id: u(`team:${name}`), name, slug: name, owner_id: u('owner'), stripe_subscription_id: sub });
const setPlan = (team: string, sub: string | null) => upd('teams', { stripe_subscription_id: sub }, [['id', team]]);
/** The website's update when an ended team comes back: only while it is still ended. */
const bringBack = (team: string, sub: string): ApiRequest => ({
  kind: 'query', op: 'update', table: 'teams', values: { name: 'Back', slug: `back-${team}`, stripe_subscription_id: sub }, returning: true,
  filters: [{ column: 'id', op: 'eq', value: team }, { column: 'stripe_subscription_id', op: 'is', value: null }],
});
const finish = (team: string, sub: string): ApiRequest => ({ kind: 'rpc', fn: 'finish_team_dissolution', args: { p_team_id: team, p_subscription_id: sub } });

describe('one plan belongs to one team', () => {
  let w: World;
  const planOf = async (team: string) => (await w.row('teams', { id: team }))?.stripe_subscription_id;
  const teamsOn = async (sub: string) => (await w.rows('teams', [{ column: 'stripe_subscription_id', op: 'eq', value: sub }])).length;

  beforeEach(async () => {
    w = await World.create();
    await w.mkUser('owner', 'team');
  });

  it('refuses a second team with the same plan, new or changed', async () => {
    await w.ok('service', newTeam('first', plan));
    expect(await w.err('service', newTeam('second', plan))).toBe(taken);
    await w.ok('service', newTeam('second', null));
    expect(await w.err('service', setPlan(second, plan))).toBe(taken);
    expect(await w.err('service', bringBack(second, plan))).toBe(taken);
    expect(await w.row('teams', { id: second })).toMatchObject({ name: 'second', stripe_subscription_id: null });
  });

  it('lets one of several writers have the plan when they come at once', async () => {
    await w.ok('service', newTeam('ended', null));
    const answers = await Promise.all([newTeam('first', plan), newTeam('second', plan), bringBack(u('team:ended'), plan)].map((req) => w.call('service', req)));
    expect(answers.map((a) => a.body.error?.code ?? null).sort()).toEqual(['23505', '23505', null]);
    expect(await teamsOn(plan)).toBe(1);
  });

  it('allows any number of teams without a plan', async () => {
    for (const name of ['first', 'second', 'third']) await w.ok('service', newTeam(name, null));
    for (const name of ['fourth', 'fifth']) {
      await w.ok('service', newTeam(name, `sub_${name}`));
      await w.ok('service', setPlan(u(`team:${name}`), null));
    }
    expect((await w.rows('teams')).map((t) => t.stripe_subscription_id)).toEqual([null, null, null, null, null]);
  });

  it('lets a plan end and come back, on the same team or on another', async () => {
    await w.ok('service', newTeam('first', plan));
    await w.ok('service', newTeam('second', null));
    await w.ok('service', finish(first, plan));
    expect(await affected(w, 'service', bringBack(first, plan))).toBe(1);
    await w.ok('service', setPlan(first, null));
    expect(await affected(w, 'service', bringBack(second, plan))).toBe(1);
    await w.ok('service', finish(second, plan));
    expect([await planOf(first), await planOf(second)]).toEqual([null, null]);
  });

  describe('two teams that shared a plan before the rule', () => {
    beforeEach(async () => {
      await w.ok('service', newTeam('first', plan));
      await w.ok('service', newTeam('second', null));
      w.store.tables.get('teams')!.get(second)!.stripe_subscription_id = plan;
    });

    it('both can still be changed, and no third one gets the plan', async () => {
      for (const team of [first, second]) await w.ok('service', upd('teams', { max_seats: 9, stripe_subscription_id: plan }, [['id', team]]));
      expect((await w.rows('teams')).map((t) => t.max_seats)).toEqual([9, 9]);
      expect(await w.err('service', newTeam('third', plan))).toBe(taken);
    });

    it('either can lose the plan, and then the other is the only one', async () => {
      await w.ok('service', finish(second, plan));
      expect(await planOf(first)).toBe(plan);
      expect(await w.err('service', setPlan(second, plan))).toBe(taken);
      await w.ok('service', finish(first, plan));
      expect(await teamsOn(plan)).toBe(0);
    });

    it('are found by the check, which changes nothing', async () => {
      const db = new ConduitDb(async (body) => {
        const { status, body: answer } = await w.call('service', JSON.parse(body) as ApiRequest);
        return { status, body: JSON.stringify(answer) };
      });
      await w.ok('service', newTeam('third', 'sub_other'));
      for (const name of ['fourth', 'fifth']) await w.ok('service', newTeam(name, null));
      const commits = w.store.commits;
      expect(await teamsSharingAPlan(db)).toEqual([{ plan, teams: [first, second].sort() }]);
      expect(w.store.commits).toBe(commits);
      await w.ok('service', setPlan(second, null));
      expect(await teamsSharingAPlan(db)).toEqual([]);
    });
  });
});
