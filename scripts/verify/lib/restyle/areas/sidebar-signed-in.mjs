// What an account adds, on the local Appwrite: the trial offer and the trial, sign-out, Settings of a
// signed-in person, a team with a shared vault and its settings, and working offline.

import { area } from '../area.mjs';
import { START, minutesAgo } from '../clock.mjs';
import { launchStage, openAcme, openFolders } from '../stage.mjs';
import { answerCalls, closeDialog, dialogs, emit, gone, press, see, until } from '../steps.mjs';
import { saved } from '../sync-mark.mjs';
import { ROOT, turnTo } from './settings.mjs';
import { addTeamMember, createTeamVault } from '../../team.mjs';
import { openTeamVaultInUi } from '../../team-flows.mjs';
import { openSettings } from '../../settings-flows.mjs';
import { ACME, VAULT_PASSWORD, vaultPath } from '../../restyle-data.mjs';
import { invoke } from '../../ui.mjs';

const DEVICE = 'rsig';
const PANE = '[data-cv-shell-vaults]';
const DAY_MS = 86_400_000;
const SHARED = 'Acme Shared';

const phone = (id, over) => ({ id, hostId: 'h1', hostName: 'Studio Mac', remoteName: "Alex's iPhone", pairedAt: Date.parse(minutesAgo(9 * 24 * 60)), lastUsedAt: Date.parse(minutesAgo(130)), thisHost: true, ...over });
const PHONES = { remotes: [phone('p1'), phone('p2', { remoteName: 'iPad', hostId: 'h2', hostName: 'Office iMac', thisHost: false, lastUsedAt: null })] };

const logged = (id, action, who, minutes, target) => ({ id, team_id: 't', team_vault_id: 'v', actor_id: who, actor_email: 'alex@acme.example', actor_display_name: who, action, details: {}, created_at: minutesAgo(minutes), ...target });
const LOGIN = { target_type: 'entry', target_id: 'e', target_name: 'Firewall admin' };
const AUDIT_LOG = [
  logged('a1', 'entry_view', 'Sam Lee', 25, LOGIN),
  logged('a2', 'entry_update', 'Sam Lee', 70, LOGIN),
  logged('a3', 'member_add', 'Alex Rivera', 26 * 60, { target_type: 'user', target_id: 'u', target_name: 'Sam Lee' }),
  logged('a4', 'vault_create', 'Alex Rivera', 27 * 60, { target_type: 'vault', target_id: 'v', target_name: SHARED }),
];

const setTrial = async (ctx, user, days) => {
  const [pro] = await ctx.rows('tiers', { name: 'pro' }, { columns: 'id' });
  await ctx.updateRows('user_profiles', { tier_id: pro.id, subscription_status: 'trialing', trial_ends_at: new Date(START + days * DAY_MS + DAY_MS / 2).toISOString(), has_used_trial: true }, { id: user.id });
};
const readAccount = (d) => d.page.evaluate(async () => {
  const { useAuthStore } = await import('/src/stores/authStore.ts');
  await useAuthStore.getState().refreshProfile();
});
const readTeam = (d) => d.page.evaluate(async () => {
  const { useTeamStore } = await import('/src/stores/teamStore.ts');
  await useTeamStore.getState().loadTeam();
  await useTeamStore.getState().loadTeamVaults();
});

async function person(ctx, role, name) {
  const user = await ctx.createUser(role);
  await ctx.updateRows('user_profiles', { display_name: name }, { id: user.id });
  return user;
}

export default area({
  id: 'sidebar-signed-in',
  title: 'Signed in: trial offer and trial, account, sync and phone settings, a team vault and its settings, offline',
  device: DEVICE,
  needsBackend: true,
  stage: async (ctx) => {
    const [user, colleague, proxy] = await Promise.all([person(ctx, 'free', 'Alex Rivera'), person(ctx, 'team', 'Sam Lee'), ctx.backendProxy()]);
    return { env: proxy.env, given: { user, colleague, proxy } };
  },
  async run(s) {
    const { d, ctx, given: { user, colleague, proxy } } = s;
    await ctx.flows.waitForScreen(d, 'auth');
    await ctx.flows.signIn(d, user);
    const { folders } = await openAcme(d, { signedIn: true });
    await openFolders(d, [folders.Production]);
    await s.part('trial offer', async () => {
      await see(d, 'Pro is free for 30 days', { timeoutMs: 20_000 });
      await s.shot('trial-offer', { region: 'vaults' });
      await press(d, 'Dismiss', { scope: PANE });
      await gone(d, 'Pro is free for 30 days');
    });
    await s.part('signed in', async () => {
      await s.shot('signed-in', { region: 'window' });
      await press(d, 'Sign out', { scope: '[data-cv-account-footer]' });
      await see(d, 'Sign out of Conduit?');
      await s.shot('sign-out');
      await press(d, 'Stay signed in');
    });
    await s.part('settings', async () => {
      await answerCalls(d, { remotes_list: PHONES });
      await openSettings(d, 'general');
      for (const [label, name] of [['Backup', 'backup'], ['Sync', 'sync'], ['Phone', 'phone'], ['Team', 'team-none'], ['Account', 'account']]) {
        await turnTo(d, label);
        await until(d, (root) => document.querySelector(`${root} [role=status], ${root} .animate-spin`) === null, ROOT, `the ${label} page is loaded`);
        await s.shot(`signed-in-settings-${name}`);
      }
      await closeDialog(d);
    });
    await s.part('trial', async () => {
      await setTrial(ctx, user, 20);
      await readAccount(d);
      await see(d, 'Pro trial: ', { timeoutMs: 20_000 });
      await s.shot('trial', { region: 'vaults' });
      await openSettings(d, 'account');
      await see(d, 'days left', { scope: ROOT });
      await s.shot('trial-account');
      await closeDialog(d);
      await setTrial(ctx, user, 2);
      await readAccount(d);
      await see(d, 'Pro trial: 3 days left', { timeoutMs: 20_000 });
      await s.shot('trial-ending', { region: 'vaults' });
    });
    await s.part('team', async () => {
      await ctx.setTier(user.id, 'team');
      await ctx.updateRows('user_profiles', { subscription_status: 'active', trial_ends_at: null }, { id: user.id });
      const team = await ctx.createTeam(user, { name: 'Acme IT' });
      await addTeamMember(team, colleague, 'member');
      await readAccount(d);
      await readTeam(d);
      await see(d, 'Create team vault', { scope: PANE, timeoutMs: 20_000 });
      await s.shot('team-no-vault', { region: 'vaults' });
      await emit(d, 'conduit:create-team-vault');
      await see(d, 'Create team vault', { scope: '[data-dialog-content]' });
      await s.shot('team-vault-create');
      await closeDialog(d);
      const vault = await createTeamVault(d, team, SHARED, { description: 'Logins the whole IT team uses' });
      await readTeam(d);
      await openTeamVaultInUi(d, vault);
      const { id: folder } = await invoke(d, 'folder_create', { name: 'Servers' });
      await invoke(d, 'folder_create', { name: 'Finance' });
      await invoke(d, 'entry_create', { name: 'Firewall admin', entry_type: 'credential', username: 'fw-admin', password: 'Demo-Only-9', credential_type: 'password', folder_id: folder });
      await ctx.flows.refreshEntries(d);
      await see(d, 'Finance', { scope: PANE });
      await dialogs(d, 0);
      await until(d, () => document.querySelector('[data-sidebar-panel] button[aria-label="New entry"]:enabled') !== null, null, 'the role in the team vault is known');
      await until(d, () => document.querySelector('[data-sidebar-panel] [title*="Team vault synced"]') !== null, null, 'the team vault is synced', { timeoutMs: 30_000 });
      await s.shot('team-vault', { region: 'window' });
    });
    await s.part('vault settings', async () => {
      await answerCalls(d, { team_audit_log: AUDIT_LOG });
      await emit(d, 'conduit:vault-settings', { tab: 'members' });
      await see(d, 'Alex Rivera', { scope: '[data-dialog-content]' });
      await s.shot('vault-settings-members');
      await press(d, 'Permissions');
      await see(d, 'Finance', { scope: '[data-dialog-content]' });
      await s.shot('vault-settings-permissions');
      await press(d, 'Activity');
      await see(d, 'created vault', { scope: '[data-dialog-content]' });
      await s.shot('vault-settings-activity');
      await closeDialog(d, ['Done']);
      await openSettings(d, 'team');
      await see(d, 'Sam Lee', { scope: ROOT, timeoutMs: 20_000 });
      await s.shot('team-settings');
      await closeDialog(d);
    });
    await s.part('offline', async () => {
      await saved(d);
      await ctx.quitDevice(d);
      proxy.cut();
      // The saved sign-in ends before the fixed clock's date, so this start uses the real time.
      const again = await launchStage(ctx, DEVICE, s.mode, { env: proxy.env, realClock: true });
      const offline = s.on(again);
      // A password unlock offers Quick Unlock a moment after the window is up, on a Mac with Touch ID.
      // Turned down beforehand, it never opens over the picture.
      await invoke(again, 'biometric_dismiss_prompt', { vaultPath: vaultPath(again, ACME) });
      const { outcome } = await ctx.flows.openVault(again, vaultPath(again, ACME), VAULT_PASSWORD);
      if (outcome !== 'unlocked') throw new Error(`the vault did not open offline: ${outcome}`);
      await see(again, 'Working offline');
      await offline.shot('offline', { region: 'window' }).finally(() => ctx.quitDevice(again));
      proxy.restore();
    });
  },
});
