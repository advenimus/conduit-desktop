// UX review: pairing dialog and remotes, Free plan views, Team agent trust, scheduled chats, sign out.
// Usage: node scripts/verify/ux-review/shell-more.mjs --mode dark|light --part pair|free|team|sched|signout|local
import { signIn, createVault, waitForScreen, enterLocalMode } from '../lib/flows.mjs';
import { clickText, mainEval, sleep, bodyText, invoke, waitFor, typeInto } from '../lib/ui.mjs';
import { userJwt } from '../lib/backend.mjs';
import { scanAndJoin } from '../lib/pairing-remote.mjs';
import { showPairingCode, waitForPairPhase, answerAtHost, startScenarioRelay, closePairDialog } from '../lib/pairing-flows.mjs';
import { createTeamVault } from '../lib/team.mjs';
import { openTeamVaultInUi } from '../lib/team-flows.mjs';
import { vaultPath, VAULT_PASSWORD, fillAcme, expandFolders } from '../lib/restyle-data.mjs';
import { openSettings, cancelSettings } from '../lib/settings-flows.mjs';
import { harness, parseArgs, recorder, setSize } from './lib.mjs';

const { mode, part } = parseArgs(process.argv.slice(2));
const log = (...a) => console.log('[ux]', ...a);
const section = async (label, fn) => { try { await fn(); } catch (err) { log(`SECTION FAILED ${label}: ${err.message}`); } };
const text = async (d, n = 600) => (await bodyText(d)).slice(0, n).replace(/\n/g, ' | ');

async function launch(ctx, name, user, { env = {}, settings = {}, vault = 'Acme Infrastructure', fill = false } = {}) {
  const d = await ctx.launchDevice(`${name}-${mode[0]}`, { colorScheme: mode, env: { CV_KEEP_POPUPS: '1', ...env }, settings: { theme: mode, ...settings } });
  await waitForScreen(d, 'auth');
  if (user) await signIn(d, user); else await enterLocalMode(d);
  if (vault) {
    await createVault(d, vaultPath(d, vault), VAULT_PASSWORD);
    await waitForScreen(d, 'main');
  }
  return d;
}

async function pairPart(ctx) {
  const rec = recorder('pair', mode);
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const d = await launch(ctx, 'uxp', user, { env: { CONDUIT_DEV_RELAY_URL: relay.url } });
  await setSize(d, 'normal');
  await openSettings(d, 'remotes');
  await rec.shot(d, 'normal', 'remotes-empty');
  const qr = await showPairingCode(d);
  await rec.shot(d, 'normal', 'qr');
  await setSize(d, 'small');
  await rec.shot(d, 'small', 'qr');
  await setSize(d, 'normal');
  const { jwt } = await userJwt(user);
  const phone = await scanAndJoin(relay.url, { jwt, qr, name: "Chris's iPhone" });
  ctx.onClose('phone', () => phone.close());
  await phone.hello();
  await waitForPairPhase(d, 'comparing');
  await rec.shot(d, 'normal', 'compare-code');
  phone.confirm();
  await sleep(600);
  await rec.shot(d, 'normal', 'compare-waiting-or-paired');
  await answerAtHost(d, true);
  await phone.nextMessage({ timeoutMs: 15_000 });
  await waitForPairPhase(d, 'paired');
  await rec.shot(d, 'normal', 'paired');
  await clickText(d, 'Done', { exact: true });
  await sleep(700);
  await rec.shot(d, 'normal', 'remotes-list');
  await setSize(d, 'small');
  await rec.shot(d, 'small', 'remotes-list');
  await setSize(d, 'normal');
  await section('remove', async () => {
    await clickText(d, 'Remove', { exact: true });
    await sleep(600);
    await rec.shot(d, 'normal', 'remove-confirm');
    await d.page.keyboard.press('Escape');
    await sleep(400);
  });
  await section('offline', async () => {
    if (!(await d.page.evaluate(() => !!document.querySelector('[data-cv-settings]')))) await openSettings(d, 'remotes');
    await relay.stop();
    await sleep(500);
    await clickText(d, 'Pair another phone', { exact: true });
    await sleep(4000);
    log('offline pair text:', await text(d, 800));
    await rec.shot(d, 'normal', 'pair-relay-down');
  });
}

async function freePart(ctx) {
  const rec = recorder('free', mode);
  const user = await ctx.createUser('free');
  const d = await launch(ctx, 'uxe', user);
  await setSize(d, 'normal');
  await rec.shot(d, 'normal', 'main-free');
  for (const tab of ['remotes', 'sync', 'backup', 'mobile', 'ai/activity', 'team', 'account', 'ai/agent']) {
    await section(`free ${tab}`, async () => {
      await openSettings(d, tab);
      await sleep(700);
      await rec.shot(d, 'normal', `free-${tab.replace('/', '-')}`);
      if (tab === 'remotes') {
        await clickText(d, 'Pair your phone', { exact: true });
        await sleep(3500);
        log('free pair text:', await text(d, 800));
        await rec.shot(d, 'normal', 'free-pair-dialog');
        await clickText(d, 'Close', { exact: true }).catch(() => {});
      }
      await cancelSettings(d);
    });
  }
  await section('scheduled free', async () => {
    await clickText(d, 'Scheduled', { exact: false });
    await sleep(700);
    await rec.shot(d, 'normal', 'free-scheduled-open');
    await clickText(d, 'New scheduled chat', { exact: false });
    await sleep(900);
    await rec.shot(d, 'normal', 'free-scheduled-dialog');
    log('sched dialog text:', await text(d, 900));
  });
}

async function schedPart(ctx) {
  const rec = recorder('sched', mode);
  const user = await ctx.createUser('pro');
  const d = await launch(ctx, 'uxd', user);
  await setSize(d, 'normal');
  await clickText(d, 'Scheduled', { exact: false });
  await sleep(700);
  await rec.shot(d, 'normal', 'sched-empty');
  await clickText(d, 'New scheduled chat', { exact: false });
  await sleep(900);
  await rec.shot(d, 'normal', 'sched-dialog-blank');
  log('sched dialog text:', await text(d, 1000));
  await section('fill', async () => {
    const inputs = await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] input, [data-dialog-content] textarea, [data-dialog-content] select')].map((e) => `${e.tagName}:${e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.name || e.id}`));
    log('sched inputs:', JSON.stringify(inputs));
    await d.page.locator('[data-dialog-content] input[type=text], [data-dialog-content] input:not([type])').first().fill('Check disk space');
    await d.page.locator('[data-dialog-content] textarea').first().fill('Look at db-01 and tell me if any disk is over 80 percent full.');
    await rec.shot(d, 'normal', 'sched-dialog-filled');
    await setSize(d, 'small');
    const survived = await d.page.evaluate(() => !!document.querySelector('[data-dialog-content]'));
    log('sched dialog survives resize to small:', survived);
    await rec.shot(d, 'small', 'sched-dialog-after-resize');
    await setSize(d, 'normal');
    if (!survived) { await clickText(d, 'New scheduled chat', { exact: false }); await sleep(600); await d.page.locator('[data-dialog-content] input').first().fill('Check disk space'); await d.page.locator('[data-dialog-content] textarea').first().fill('Look at db-01.'); }
    await clickText(d, 'Create', { exact: true, selector: 'button' });
    await sleep(1200);
    await rec.shot(d, 'normal', 'sched-list-row');
    log('after save text:', await text(d, 500));
  });
  await section('row menu', async () => {
    await d.page.locator('button[aria-label="More"]').first().click();
    await sleep(500);
    await rec.shot(d, 'normal', 'sched-row-menu');
  });
}

async function teamPart(ctx) {
  const rec = recorder('team', mode);
  const admin = await ctx.createUser('team');
  const member = await ctx.createUser('team');
  const team = await ctx.createTeam(admin, { name: 'Northwind IT', members: [{ user: member, role: 'member' }] });
  const a = await launch(ctx, 'uxta', admin, { vault: 'Admin Personal' });
  await setSize(a, 'normal');
  await openSettings(a, 'team');
  await sleep(1500);
  await rec.shot(a, 'normal', 'team-admin');
  log('team admin text:', await text(a, 900));
  await setSize(a, 'small');
  await rec.shot(a, 'small', 'team-admin');
  await setSize(a, 'normal');
  const switchState = await a.page.evaluate(() => [...document.querySelectorAll('[data-cv-team-agent-trust] [role=switch]')].map((s) => ({ checked: s.getAttribute('aria-checked'), label: s.getAttribute('aria-label'), labelledby: s.getAttribute('aria-labelledby'), labelFor: document.querySelector(`label[for="${s.id}"]`)?.textContent ?? null })));
  log('agent trust switch a11y:', JSON.stringify(switchState));
  await cancelSettings(a);
  // member
  const m = await launch(ctx, 'uxtm', member, { vault: 'Member Personal' });
  await setSize(m, 'normal');
  await openSettings(m, 'team');
  await sleep(1500);
  await rec.shot(m, 'normal', 'team-member');
  await cancelSettings(m);
  // admin allows trust, member opens a team vault, trust dialog
  await section('trust dialog', async () => {
    await openSettings(a, 'team');
    await d_click_switch(a);
    await sleep(900);
    await rec.shot(a, 'normal', 'team-admin-allowed');
    await cancelSettings(a);
    const vault = await createTeamVault(a, team, 'Ops Shared');
    await openTeamVaultInUi(m, vault).catch((e) => log('member open team vault failed:', e.message));
    await sleep(1500);
    await rec.shot(m, 'normal', 'team-vault-member');
    await m.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /not trusted/i.test(b.textContent || b.getAttribute('aria-label') || ''))?.click());
    await sleep(900);
    await rec.shot(m, 'normal', 'trust-dialog-team');
    log('trust dialog text:', await text(m, 1200));
  });
}

async function d_click_switch(d) {
  await d.page.locator('[data-cv-team-agent-trust] [role=switch]').first().click();
}

async function localPart(ctx) {
  const rec = recorder('local', mode);
  const d = await launch(ctx, 'uxl', null);
  await setSize(d, 'normal');
  await rec.shot(d, 'normal', 'main-local');
  for (const tab of ['account', 'remotes', 'sync', 'ai/activity']) {
    await section(`local ${tab}`, async () => {
      await openSettings(d, tab);
      await sleep(700);
      await rec.shot(d, 'normal', `local-${tab.replace('/', '-')}`);
      await cancelSettings(d);
    });
  }
  await section('trust dialog personal', async () => {
    await d.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /not trusted/i.test(b.textContent || b.getAttribute('aria-label') || ''))?.click());
    await sleep(900);
    await rec.shot(d, 'normal', 'trust-dialog-personal');
    log('trust dialog text:', await text(d, 1200));
  });
}

async function signoutPart(ctx) {
  const rec = recorder('signout', mode);
  const user = await ctx.createUser('pro');
  const d = await launch(ctx, 'uxo', user);
  await setSize(d, 'normal');
  await d.page.locator('button[aria-label="Sign Out"]').first().click();
  await sleep(700);
  await rec.shot(d, 'normal', 'signout-confirm-panel');
  log('confirm text:', await text(d, 600));
  await d.page.keyboard.press('Escape');
  await sleep(500);
  await openSettings(d, 'account');
  await d.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Sign Out$/.test(b.textContent.trim()))?.click());
  await sleep(500);
  await rec.shot(d, 'normal', 'signout-confirm-settings');
  await d.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Confirm$/.test(b.textContent.trim()))?.click());
  await sleep(2500);
  log('after sign out:', await text(d, 500));
  await rec.shot(d, 'normal', 'after-signout');
}

process.exit(await harness(async (ctx) => {
  const parts = { pair: pairPart, free: freePart, sched: schedPart, team: teamPart, local: localPart, signout: signoutPart };
  for (const p of part.split(',')) await parts[p](ctx);
}));
