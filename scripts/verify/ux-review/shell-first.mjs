// UX review: first run (auth, onboarding, engine picker) and the upgrade run (What's New, the external
// agents notice). Usage: node scripts/verify/ux-review/shell-first.mjs --mode dark|light
import { passwordSession } from '../lib/backend.mjs';
import { createVault, waitForScreen } from '../lib/flows.mjs';
import { bodyText, mainEval, sleep, waitFor, waitForText, clickText } from '../lib/ui.mjs';
import { vaultPath, VAULT_PASSWORD } from '../lib/restyle-data.mjs';
import { harness, parseArgs, recorder, setSize, SIZES, dragSummary } from './lib.mjs';

const { mode } = parseArgs(process.argv.slice(2));

async function deepLinkSignIn(d, user) {
  const { userId, sessionSecret } = await passwordSession(user);
  const url = `conduit://auth/callback#user_id=${userId}&session=${encodeURIComponent(sessionSecret)}`;
  await mainEval(d, ({ app }, link) => app.emit('open-url', { preventDefault() {} }, link), url, { label: 'deep link' });
}

const FIRST = { onboarding_completed: false, last_seen_whats_new_version: undefined, engine_picker_completed: undefined, allow_external_agents: false, external_agent_mode: undefined, external_agents_notice_seen: true };

async function firstRun(ctx, rec) {
  const user = await ctx.createUser('pro');
  const d = await ctx.launchDevice(`uxf-${mode[0]}`, { colorScheme: mode, settings: { theme: mode, ...FIRST } });
  await waitForScreen(d, 'auth');
  for (const size of Object.keys(SIZES)) {
    await setSize(d, size);
    await rec.shot(d, size, 'auth');
    if (size === 'normal') console.log('[ux] drag auth:', JSON.stringify(await dragSummary(d)));
  }
  await setSize(d, 'normal');
  await deepLinkSignIn(d, user);
  await sleep(6000);
  console.log('[ux] after sign-in:', (await bodyText(d)).slice(0, 300).replace(/\n/g, ' | '));
  await waitForText(d, 'Welcome to Conduit', { timeoutMs: 30_000 });
  await sleep(1500);
  for (const size of ['small', 'wide', 'normal']) {
    await setSize(d, size);
    await rec.shot(d, size, 'onboarding-1', { wait: 900 });
    if (size === 'normal') console.log('[ux] drag onboarding:', JSON.stringify(await dragSummary(d)));
  }
  const text = await bodyText(d);
  console.log('[ux] onboarding text:', text.slice(0, 400).replace(/\n/g, ' | '));
  // Step through every step with the arrow key, shooting each at normal size.
  const total = Number((text.match(/\d+ of (\d+)/) ?? [])[1] ?? 1);
  for (let i = 2; i <= total; i++) {
    await d.page.keyboard.press('ArrowRight');
    await sleep(900);
    if (i === 2 || i === total || i % 3 === 0) await rec.shot(d, 'normal', `onboarding-${i}`);
  }
  await clickText(d, 'Skip', { exact: true });
  await waitFor(async () => !(await bodyText(d)).includes('Welcome to Conduit') && !(await bodyText(d)).match(/\d+ of \d+/), { timeoutMs: 15_000, label: 'onboarding closed' });
  await sleep(1200);
  for (const size of Object.keys(SIZES)) {
    await setSize(d, size);
    await rec.shot(d, size, 'hub-after-onboarding');
    if (size === 'normal') console.log('[ux] drag hub:', JSON.stringify(await dragSummary(d)));
  }
  await setSize(d, 'normal');
  await createVault(d, vaultPath(d, 'First Vault'), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await sleep(1500);
  await rec.shot(d, 'normal', 'main-first-vault');
  console.log('[ux] first-run drag probe skipped (see main)');
  await clickText(d, 'New chat', { exact: false });
  await sleep(1500);
  await rec.shot(d, 'normal', 'first-new-chat');
  console.log('[ux] first new chat text:', (await bodyText(d)).slice(0, 700).replace(/\n/g, ' | '));
  // AI panel, engine picker
  const toggled = await d.page.evaluate(() => {
    const b = document.querySelector('[data-cv-ai-toggle]');
    if (b) { b.click(); return true; }
    return false;
  });
  console.log('[ux] ai toggle clicked:', toggled);
  await sleep(1500);
  await rec.shot(d, 'normal', 'engine-picker-or-chat');
  console.log('[ux] after ai toggle text:', (await bodyText(d)).slice(0, 500).replace(/\n/g, ' | '));
  await setSize(d, 'small');
  await rec.shot(d, 'small', 'engine-picker-or-chat');
}

async function announceFocus(d) {
  const origin = new URL(d.page.url()).origin;
  await mainEval(d, ({ BrowserWindow }, o) => {
    const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(o) && !/\.html(\?|#|$)/.test(x.webContents.getURL().slice(o.length)));
    win.isFocused = () => true;
    win.emit('focus');
  }, origin, { label: 'focus' });
}

async function upgradeRun(ctx, rec) {
  const user = await ctx.createUser('pro');
  const d = await ctx.launchDevice(`uxu-${mode[0]}`, {
    colorScheme: mode,
    settings: { theme: mode, last_seen_whats_new_version: '0.17.0', allow_external_agents: undefined, external_agent_mode: undefined, external_agents_notice_seen: false },
  });
  await waitForScreen(d, 'auth');
  await deepLinkSignIn(d, user);
  await sleep(3500);
  await setSize(d, 'normal');
  await announceFocus(d);
  await sleep(1500);
  await rec.shot(d, 'normal', 'external-agents-notice');
  await setSize(d, 'small');
  await sleep(800);
  await rec.shot(d, 'small', 'external-agents-notice');
  await setSize(d, 'normal');
  const hubButtons = await d.page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()).filter(Boolean));
  console.log('[ux] hub buttons:', JSON.stringify(hubButtons));
  await d.page.evaluate(() => document.dispatchEvent(new CustomEvent('conduit:settings', { detail: { tab: 'ai/agent' } })));
  await sleep(1500);
  console.log('[ux] settings from hub:', await d.page.evaluate(() => !!document.querySelector('[data-cv-settings]')));
  await rec.shot(d, 'normal', 'hub-settings-via-event');
  await d.page.keyboard.press('Escape');
  await sleep(500);
  await createVault(d, vaultPath(d, 'Upgrade Vault'), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await sleep(1500);
  await rec.shot(d, 'normal', 'settings-popped-after-vault-open');
  await d.page.evaluate(() => [...document.querySelectorAll('[data-cv-settings] button')].find((b) => b.textContent.trim() === 'Cancel')?.click());
  await sleep(600);
  await d.page.evaluate(() => document.dispatchEvent(new CustomEvent('conduit:whats-new')));
  await sleep(2500);
  console.log('[ux] whats-new text:', (await bodyText(d)).slice(0, 700).replace(/\n/g, ' | '));
  for (const size of ['normal', 'small', 'wide']) {
    await setSize(d, size);
    await rec.shot(d, size, 'whats-new', { wait: 800 });
  }
}

process.exit(await harness(async (ctx) => {
  const rec = recorder('shell', mode);
  const part = parseArgs(process.argv.slice(2)).part;
  if (part === 'first' || part === 'all') await firstRun(ctx, rec);
  if (part === 'upgrade' || part === 'all') await upgradeRun(ctx, rec);
}));
