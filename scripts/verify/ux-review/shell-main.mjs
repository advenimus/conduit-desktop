// UX review: the signed-in shell (layout at three sizes, vault panel, title bar, toasts, focus), every
// Settings tab, and signing out. Usage: node scripts/verify/ux-review/shell-main.mjs --mode dark|light --part shell|settings|signout
import { signIn, createVault, waitForScreen } from '../lib/flows.mjs';
import { clickText, mainEval, sleep, waitFor, bodyText, invoke } from '../lib/ui.mjs';
import { vaultPath, VAULT_PASSWORD, fillAcme, expandFolders, selectEntry, setSidebar, startTestSite, withStores, openReferenceSessions } from '../lib/restyle-data.mjs';
import { showReferenceToasts, clearToasts } from '../lib/restyle-flows.mjs';
import { openSettings, cancelSettings } from '../lib/settings-flows.mjs';
import { harness, parseArgs, recorder, setSize, SIZES, contrastProbe } from './lib.mjs';

const { mode, part, sizes } = parseArgs(process.argv.slice(2));
const log = (...a) => console.log('[ux]', ...a);

async function section(label, fn) {
  try { await fn(); } catch (err) { log(`SECTION FAILED ${label}: ${err.message}`); }
}

async function setup(ctx, name, { sessions = true, extra = {} } = {}) {
  const user = await ctx.createUser('pro');
  const site = await startTestSite(ctx.run);
  const d = await ctx.launchDevice(`${name}-${mode[0]}`, { colorScheme: mode, env: { CV_KEEP_POPUPS: '1' }, settings: { theme: mode, ...extra } });
  await waitForScreen(d, 'auth');
  await signIn(d, user);
  await createVault(d, vaultPath(d, 'Acme Infrastructure'), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  const ids = await fillAcme(d, { siteUrl: site.url });
  if (sessions) await openReferenceSessions(d, ids);
  await expandFolders(d);
  await selectEntry(d, ids.web);
  return { d, user, ids };
}

// Which parts of the top 38px band drag the window, by sampling the DOM along its middle.
function dragProbe() {
  const out = [];
  const y = 18;
  let prev = null;
  for (let x = 0; x < window.innerWidth; x += 4) {
    const el = document.elementFromPoint(x, y);
    let region = 'none';
    let node = el;
    while (node && node !== document.documentElement) {
      const r = getComputedStyle(node).getPropertyValue('-webkit-app-region');
      if (r === 'drag' || r === 'no-drag') { region = r; break; }
      node = node.parentElement;
    }
    const tag = el ? `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}` : 'null';
    if (!prev || prev.region !== region) { prev = { from: x, region, first: tag }; out.push(prev); }
    prev.to = x;
  }
  return out;
}

async function focusProbe(d, rec, size, count = 14) {
  await d.page.evaluate(() => document.activeElement?.blur?.());
  const rows = [];
  for (let i = 0; i < count; i++) {
    await d.page.keyboard.press('Tab');
    await sleep(120);
    rows.push(await d.page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { el: 'body' };
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent?.trim().slice(0, 30) || '';
      return { el: `${el.tagName.toLowerCase()} "${label}"`, outline: cs.outlineStyle !== 'none' ? `${cs.outlineWidth} ${cs.outlineColor}` : 'none', shadow: cs.boxShadow === 'none' ? 'none' : cs.boxShadow.slice(0, 50), vis: r.width > 0 && r.height > 0 };
    }));
  }
  for (const [i, r] of rows.entries()) log(`focus ${size} #${i + 1}: ${JSON.stringify(r)}`);
  return rows;
}

async function shellPart(ctx) {
  const rec = recorder('shell', mode);
  const { d, ids } = await setup(ctx, 'uxs');
  for (const size of sizes) {
    await section(`shell ${size}`, async () => {
      await setSize(d, size);
      await withStores(d, () => true, null);
      await setSidebar(d, 'docked');
      await rec.shot(d, size, 'main');
      if (size === 'normal') log(`contrast main ${mode}:`, JSON.stringify(await contrastProbe(d, { limit: 8, all: true })));
      await setSidebar(d, 'hidden');
      await rec.shot(d, size, 'vaults-hidden');
      await withStores(d, (_, s) => { s.sidebar.getState().toggleChats(); return true; });
      await sleep(400);
      await rec.shot(d, size, 'both-hidden');
      await withStores(d, (_, s) => { s.sidebar.getState().showChats(); s.sidebar.getState().showVaults(); return true; });
      await sleep(400);
      await rec.shot(d, size, 'both-shown');
    });
  }
  await setSize(d, 'normal');
  await section('toasts', async () => {
    await showReferenceToasts(d);
    await rec.shot(d, 'normal', 'toasts');
    await setSize(d, 'small');
    await sleep(600);
    await rec.shot(d, 'small', 'toasts');
    await clearToasts(d);
    await setSize(d, 'normal');
  });
  await section('ai panel', async () => {
    await d.page.evaluate(() => document.querySelector('[data-cv-ai-toggle]')?.click());
    await sleep(1500);
    await rec.shot(d, 'normal', 'ai-panel-open');
    await d.page.evaluate(() => document.querySelector('[data-cv-ai-toggle]')?.click());
    await sleep(600);
  });
  await section('new chat', async () => {
    await clickText(d, 'New chat', { exact: false });
    await sleep(1500);
    await rec.shot(d, 'normal', 'new-chat');
    log('new chat text:', (await bodyText(d)).slice(0, 500).replace(/\n/g, ' | '));
  });
  await section('scheduled', async () => {
    await clickText(d, 'Scheduled', { exact: false });
    await sleep(900);
    await rec.shot(d, 'normal', 'scheduled-open');
  });
  await section('focus', async () => {
    await d.page.evaluate(() => document.body.focus());
    const rows = await focusProbe(d, rec, 'normal');
    await rec.shot(d, 'normal', 'focus-after-tabs');
  });
  await section('menus', async () => {
    // Left chat rail "New chat" and vault panel header buttons: hover titles
    const titles = await d.page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => !b.textContent.trim()).map((b) => b.getAttribute('aria-label') || b.getAttribute('title') || '(none)'));
    log('icon-only buttons (aria-label or title):', JSON.stringify(titles));
  });
}

const TABS = ['general', 'appearance', 'security', 'sessions/terminal', 'sessions/ssh', 'sessions/rdp', 'sessions/vnc', 'sessions/web', 'ai/agent', 'ai/activity', 'backup', 'sync', 'mobile', 'remotes', 'team', 'account'];

async function settingsPart(ctx) {
  const rec = recorder('settings', mode);
  const { d } = await setup(ctx, 'uxg', { sessions: false, extra: { allow_external_agents: true, external_agent_mode: undefined } });
  // an agent call so Agent activity has rows
  await section('activity rows', async () => {
    const mcp = await ctx.connectMcp(d, { clientName: 'Claude Code' });
    await mcp.callTool('entry_list', {});
    await mcp.callTool('entry_list', {});
  });
  for (const size of sizes) {
    await setSize(d, size);
    for (const tab of TABS) {
      if (size !== 'normal' && !['general', 'ai/agent', 'remotes', 'team', 'account', 'ai/activity'].includes(tab)) continue;
      await section(`settings ${tab} ${size}`, async () => {
        await openSettings(d, tab);
        await sleep(700);
        const safe = tab.replace('/', '-');
        await rec.shot(d, size, `${safe}`);
        if (size === 'normal') log(`contrast settings ${tab} ${mode}:`, JSON.stringify(await contrastProbe(d, { scope: '[data-cv-settings]', limit: 6 })));
        const scrolled = await d.page.evaluate(() => {
          const c = document.querySelector('[data-cv-settings] .overflow-y-auto.p-4') ?? [...document.querySelectorAll('[data-cv-settings] div')].find((e) => getComputedStyle(e).overflowY === 'auto' && e.scrollHeight > e.clientHeight + 4 && !e.hasAttribute('data-cv-settings-nav'));
          if (!c || c.scrollHeight <= c.clientHeight + 4) return null;
          const total = c.scrollHeight; const h = c.clientHeight;
          c.scrollTop = c.scrollHeight;
          return { total, h };
        });
        if (scrolled) {
          log(`settings ${tab} ${size} scrolls: ${scrolled.total}px in ${scrolled.h}px`);
          const steps = Math.ceil(scrolled.total / (scrolled.h - 40)) - 1;
          for (let k = 1; k <= steps; k++) {
            await d.page.evaluate(([k2, h]) => {
              const c = [...document.querySelectorAll('[data-cv-settings] div')].find((e) => getComputedStyle(e).overflowY === 'auto' && e.scrollHeight > e.clientHeight + 4 && !e.hasAttribute('data-cv-settings-nav'));
              if (c) c.scrollTop = k2 * (h - 40);
            }, [k, scrolled.h]);
            await sleep(300);
            await rec.shot(d, size, `${safe}-scroll${k}`);
          }
        }
        if (tab === 'ai/agent' && size === 'normal') {
          await d.page.evaluate(() => { const c = [...document.querySelectorAll('[data-cv-settings] div')].find((e) => getComputedStyle(e).overflowY === 'auto' && !e.hasAttribute('data-cv-settings-nav')); if (c) c.scrollTop = 0; });
          await d.page.locator('[role=switch][aria-label="Allow external agents"]').click();
          await sleep(400);
          await rec.shot(d, size, 'ai-agent-external-off');
        }
        await cancelSettings(d);
      });
    }
  }
}

async function signoutPart(ctx) {
  const rec = recorder('signout', mode);
  const { d } = await setup(ctx, 'uxo', { sessions: false });
  await rec.shot(d, 'normal', 'before');
  await section('signout', async () => {
    const found = await d.page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.getAttribute('title')).filter((t) => t && /sign|log ?out|account/i.test(t)));
    log('sign-out candidates:', JSON.stringify(found));
    await d.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /sign out|log out/i.test(b.getAttribute('aria-label') || b.getAttribute('title') || ''))?.click());
    await sleep(1000);
    await rec.shot(d, 'normal', 'signout-click');
    log('after click:', (await bodyText(d)).slice(0, 400).replace(/\n/g, ' | '));
  });
}

process.exit(await harness(async (ctx) => {
  if (part === 'shell') await shellPart(ctx);
  if (part === 'settings') await settingsPart(ctx);
  if (part === 'signout') await signoutPart(ctx);
}));
