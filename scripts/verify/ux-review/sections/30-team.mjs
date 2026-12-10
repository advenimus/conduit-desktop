import { shot } from '../shotlib.mjs';
import { createTeamVault } from '../../lib/team.mjs';
import { openTeamVaultInUi } from '../../lib/team-flows.mjs';
import { invoke, sleep, withTimeout } from '../../lib/ui.mjs';

export default async (h) => {
  const { d, ctx, team } = h;
  const out = {};
  await invoke(d, 'auth_refresh', undefined, { timeoutMs: 30_000 });
  const vault = await createTeamVault(d, team, 'Northwind Shared Operations');
  h.teamVault = vault;
  await withTimeout(d.page.evaluate(async () => {
    const { useTeamStore } = await import('/src/stores/teamStore.ts');
    await useTeamStore.getState().loadTeam();
    await useTeamStore.getState().loadTeamVaults();
    return true;
  }), 30_000, 'reload team');
  await openTeamVaultInUi(d, vault);
  await sleep(1500);
  out.vaults = (await invoke(d, 'open_vaults_list')).vaults.map((v) => [v.displayName, v.kind, v.id]);
  await shot(h, 'two-vaults-team-front');
  return out;
};
