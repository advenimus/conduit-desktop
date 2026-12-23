import type { ConduitDb } from '../../src/client/index.ts';

/** Plans that more than one team has. `db` is signed in as the service. */
export async function teamsSharingAPlan(db: ConduitDb): Promise<{ plan: string; teams: string[] }[]> {
  const { data, error } = await db.from<{ id: string; stripe_subscription_id: string | null }[]>('teams').select('id, stripe_subscription_id');
  if (error) throw new Error(`teams: ${error.code} ${error.message}`);
  const byPlan = new Map<string, string[]>();
  for (const { id, stripe_subscription_id: plan } of data ?? []) {
    if (plan !== null) byPlan.set(plan, [...(byPlan.get(plan) ?? []), id]);
  }
  return [...byPlan].filter(([, teams]) => teams.length > 1).map(([plan, teams]) => ({ plan, teams: teams.sort() }));
}
