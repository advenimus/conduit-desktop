#!/usr/bin/env node
// "After" shots of the vault scope build (not shipped; a UX review). Runs on its own, in local mode, no Appwrite.
// Usage: node scripts/verify/ux-review/sections-vault-scope.mjs [--out dir]
// Files: vs-01 .. vs-08 in dark, plus vs-02-home-two-vaults-light, 1440x900, into the out folder.

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from '../lib/run-context.mjs';
import { captureWindow } from '../lib/window-capture.mjs';
import { dispatchDocumentEvent, invoke, mainEval, sleep, waitFor } from '../lib/ui.mjs';
import { overlayPage, toasts } from '../lib/ui-forms.mjs';
import { recentRowMenu, lockedRowUnlock } from '../lib/startup-flows.mjs';
import { PASSWORD, launchReviewDevice } from './review-kit.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';

const OUT = path.join(REPO, 'docs', 'wayfinder', 'headless-agent', 'build', 'findings', 'ux-review', 'vault-scope');
const PASSWORD_INPUT = 'input[placeholder="Enter master password"]';
const SUBMIT = '[data-dialog-content] form button[type=submit]';
const SETTINGS = '[data-cv-settings]';

const WORK_ENTRIES = [
  ['web-01', 'ssh', '10.0.0.11', true], ['db-01', 'ssh', '10.0.0.12', false], ['DC-01', 'rdp', '10.0.10.5', true], ['Grafana', 'web', null, false],
];
const LAB_ENTRIES = [['lab-gpu', 'ssh', '10.9.0.4', true], ['lab-nas', 'ssh', '10.9.0.8', false], ['Mac mini', 'vnc', '10.9.0.20', false]];

function parseArgs(argv) {
  const i = argv.indexOf('--out');
  return { out: path.resolve(i === -1 ? OUT : argv[i + 1]) };
}

/** The toast window sits outside the page capture, so its own page is saved beside the shot, cropped to the toast. */
async function saveToast(d, file, live) {
  const png = await overlayPage(d).screenshot({ omitBackground: true }).catch(() => null);
  if (!png) return;
  const toastFile = file.replace(/\.png$/, '-toast.png');
  fs.writeFileSync(toastFile, await sharp(png).trim().png().toBuffer());
  console.log(`[vs] toast saved ${path.basename(toastFile)}: ${live.map((t) => t.title).join('; ')}`);
}

function recorder(out) {
  fs.mkdirSync(out, { recursive: true });
  const shots = [];
  const notes = [];
  return {
    shots,
    notes,
    note(key, value) { notes.push({ key, value }); console.log(`[vs] note ${key}: ${JSON.stringify(value)}`); },
    async shot(d, name, what) {
      const file = path.join(out, `${name}.png`);
      await sleep(450);
      await captureWindow(d, file, { method: 'page' });
      shots.push({ file: `${name}.png`, what });
      console.log(`[vs] shot ${name}`);
      const live = await toasts(d).catch(() => []);
      if (live.length > 0) await saveToast(d, file, live);
    },
    write() { fs.writeFileSync(path.join(out, 'INDEX-vault-scope.json'), JSON.stringify({ shots, notes }, null, 2)); },
  };
}

/** Elements under `scope` whose text is wider than their box (cut or ellipsized). */
function clippedText(d, scope) {
  return d.page.evaluate((root) => [...document.querySelectorAll(`${root} *`)]
    .filter((el) => el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 1 && el.getClientRects().length > 0)
    .map((el) => el.textContent.trim().slice(0, 60)), scope);
}

async function openVaults(d) {
  return (await invoke(d, 'open_vaults_list')).vaults;
}

async function fill(d, vaultId, rows) {
  for (const [name, type, host, favorite] of rows) {
    const fields = { vaultId, name, entry_type: type, ...(host ? { host } : {}), ...(type === 'web' ? { url: 'https://grafana.example.com' } : {}) };
    const entry = await invoke(d, 'entry_create', fields);
    if (favorite) await invoke(d, 'entry_update', { vaultId, id: entry.id, is_favorite: true });
    if (name === 'web-01' || name === 'lab-gpu' || name === 'DC-01') {
      const row = await invoke(d, 'connection_history_start', { vaultId, entryId: entry.id, protocol: type === 'web' ? 'web' : type }).catch((e) => ({ error: String(e) }));
      if (row?.id) await invoke(d, 'connection_history_end', { vaultId, id: row.id, outcome: 'closed' }).catch(() => {});
      else console.log(`[vs] history start for ${name}: ${JSON.stringify(row)}`);
    }
    await sleep(40);
  }
}

/** Work (created by the UI) and Lab (by IPC) open, filled. Returns {work, lab, workFile, labFile}. */
async function twoVaults(ctx, d, dir) {
  const workFile = path.join(dir, 'Work.conduit');
  const labFile = path.join(dir, 'Lab.conduit');
  await ctx.flows.createVault(d, workFile, PASSWORD);
  await invoke(d, 'vault_create', { filePath: labFile, masterPassword: PASSWORD });
  await waitFor(async () => (await openVaults(d)).length === 2, { label: 'two vaults open' });
  const vaults = await openVaults(d);
  const byName = (n) => vaults.find((v) => (v.displayName ?? v.name ?? path.basename(v.path ?? '')).replace(/\.conduit$/, '') === n || (v.path ?? '').endsWith(`${n}.conduit`));
  const work = byName('Work');
  const lab = byName('Lab');
  if (!work || !lab) throw new Error(`could not tell the vaults apart: ${JSON.stringify(vaults)}`);
  await fill(d, work.id, WORK_ENTRIES);
  await fill(d, lab.id, LAB_ENTRIES);
  await ctx.flows.refreshEntries(d);
  return { work, lab, workFile, labFile };
}

async function unlockRow(ctx, d, file) {
  await ctx.ui.clickSelector(d, lockedRowUnlock(file));
  await ctx.ui.waitFor(async () => (await d.page.$(PASSWORD_INPUT)) !== null, { label: 'the unlock form' });
  await ctx.ui.typeInto(d, PASSWORD_INPUT, PASSWORD);
  await ctx.ui.clickSelector(d, SUBMIT);
  await ctx.ui.waitFor(() => d.page.evaluate((f) => document.querySelector(`[data-cv-vault-section][data-cv-vault-state="open"][data-cv-vault-path="${f.replace(/"/g, '\\"')}"]`) !== null, file), { timeoutMs: 60_000, label: `${path.basename(file)} open` });
  await sleep(1500);
  await dismissOffers(ctx, d);
}

async function dismissOffers(ctx, d) {
  for (let i = 0; i < 3; i += 1) {
    const there = await d.page.evaluate(() => document.body.innerText.includes('Turn on Quick Unlock'));
    if (!there) return;
    await ctx.ui.clickText(d, 'Not now', { exact: true });
    await sleep(500);
  }
}

async function showHome(ctx, d) {
  await ctx.ui.clickSelector(d, 'button[aria-label="Home"]');
  await ctx.ui.waitForText(d, 'Welcome back');
  await sleep(1200);
}

async function closeDialog(d) {
  await d.page.keyboard.press('Escape');
  await sleep(600);
}

async function openSettingsOn(ctx, d, detail) {
  await dispatchDocumentEvent(d, 'conduit:settings', detail);
  await ctx.ui.waitFor(async () => (await d.page.$(SETTINGS)) !== null, { label: `Settings on ${detail.tab}` });
  await d.page.evaluate(() => window.electron.invoke('settings_get'));
  await sleep(1200);
}

async function step(rec, id, fn, d) {
  try {
    await fn();
  } catch (err) {
    rec.note(`${id}-FAILED`, err.message);
    if (d) await rec.shot(d, `FAIL-${id}`, `failure in ${id}`).catch(() => {});
    await d?.page.keyboard.press('Escape').catch(() => {});
  }
}

async function dark(ctx, rec) {
  const meta = { size: 'normal', mode: 'dark' };
  const d = await launchReviewDevice(ctx, meta, 'vsd', null, { createVault: false });
  const dir = path.dirname(vaultAt(ctx, 'vsd', 'files'));
  const { work, lab, workFile, labFile } = await twoVaults(ctx, d, dir);

  // 1: nothing open, two locked rows, one with the Startup tag
  await ctx.flows.lockVault(d);
  await ctx.ui.waitFor(() => d.page.evaluate(() => document.querySelectorAll('[data-cv-vault-section][data-cv-vault-state="locked"]').length >= 2), { label: 'two locked rows' });
  await recentRowMenu(d, workFile, 'start');
  await ctx.ui.waitFor(() => d.page.evaluate(() => document.body.innerText.includes('Startup')), { label: 'the Startup tag' });
  rec.note('vs-01-clipped', await clippedText(d, '[data-cv-shell-vaults], aside'));
  await rec.shot(d, 'vs-01-no-vault-shell', 'No vault open: the normal shell, the Vaults pane with "No vault is open." and two locked rows, Work tagged Startup');

  // 2: unlock both
  await unlockRow(ctx, d, workFile);
  rec.note('vs-02b-tabs', await d.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((t) => ({ tab: t.getAttribute('data-cv-tab'), selected: t.getAttribute('aria-selected') ?? t.getAttribute('data-state') ?? t.getAttribute('data-active') }))));
  await rec.shot(d, 'vs-02b-opens-on-chat', 'Right after the first unlock: the Chat tab is in front');
  await unlockRow(ctx, d, labFile);
  await showHome(ctx, d);
  rec.note('vs-02-clipped', await clippedText(d, 'main, [role="main"]'));
  await rec.shot(d, 'vs-02-home-two-vaults', 'Home over two open vaults: counts line, rows name their vault');

  // 3: Settings > All vaults with Work trusted
  await step(rec, 'vs-03', async () => {
    await invoke(d, 'vault_trust_grant', { vaultId: work.id, password: PASSWORD });
    await openSettingsOn(ctx, d, { tab: 'vaults' });
    await rec.shot(d, 'vs-03-settings-nav-all-vaults', 'Settings, Vaults group, All vaults: auto-lock and the Trusted vaults list with Work');
    await closeDialog(d);
  }, d);

  // 4: Security picker, Backup for Lab
  await step(rec, 'vs-04', async () => {
    await d.page.evaluate(async (id) => (await import('/src/stores/vaultStore.ts')).useVaultStore.getState().activateVault(id), work.id);
    await sleep(800);
    await openSettingsOn(ctx, d, { tab: 'security' });
    await rec.shot(d, 'vs-04-settings-security-picker', 'Settings > Security with two vaults open: the Vault picker at the top');
    await closeDialog(d);
    await openSettingsOn(ctx, d, { tab: 'backup', vaultId: lab.id });
    rec.note('vs-04b-picker', await d.page.evaluate((s) => document.querySelector(s)?.innerText.slice(0, 300) ?? null, SETTINGS));
    await rec.shot(d, 'vs-04b-settings-backup', 'Settings > Backup opened for Lab (the second vault)');
    await closeDialog(d);
  }, d);

  // 5: Vault settings... from the row menu of Lab
  await step(rec, 'vs-05', async () => {
    await d.page.evaluate(async (id) => (await import('/src/stores/vaultStore.ts')).useVaultStore.getState().activateVault(id), work.id);
    await sleep(800);
    await mainEval(d, ({ ipcMain }, answer) => {
      ipcMain.removeHandler('show_context_menu_popup');
      ipcMain.handle('show_context_menu_popup', async () => answer);
    }, 'settings', { label: 'answer the row menu with settings' });
    await d.page.evaluate(() => {
      const head = document.querySelector('[data-cv-vault-section][data-cv-vault-name="Lab"] [data-cv-vault-head]');
      const r = head.getBoundingClientRect();
      head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.x + 8, clientY: r.y + 8 }));
    });
    await ctx.ui.waitFor(async () => (await d.page.$(SETTINGS)) !== null, { label: 'Settings from the row menu' });
    await sleep(1200);
    await rec.shot(d, 'vs-05-row-menu-vault-settings', 'Settings opened by "Vault settings..." on the Lab row');
    await closeDialog(d);
  }, d);

  // 6: File > Export
  await step(rec, 'vs-06', async () => {
    await dispatchDocumentEvent(d, 'conduit:export-vault');
    await ctx.ui.waitForText(d, 'Export from');
    await sleep(600);
    await rec.shot(d, 'vs-06-export-from', 'File > Export with two vaults open: "Export from"');
    await closeDialog(d);
  }, d);

  // 7: trust ended notice
  await step(rec, 'vs-07', async () => {
    await mainEval(d, ({ BrowserWindow }, arg) => {
      const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('.html'));
      win.webContents.send('vault-trust:ended', { cause: 'unused', vaults: [{ vaultId: arg.id, kind: 'personal', path: arg.path }] });
    }, { id: work.id, path: workFile }, { label: 'send vault-trust:ended' });
    await sleep(1500);
    await rec.shot(d, 'vs-07-trust-ended-notice', 'The notice when trust ended by itself (30 days unused), naming Work');
  }, d);

  // 8: a soft-locked vault banner (the open-vault list in the window is set to the state; no second device)
  await step(rec, 'vs-08', async () => {
    await d.page.evaluate(async (labId) => {
      const { useVaultStore } = await import('/src/stores/vaultStore.ts');
      const s = useVaultStore.getState();
      useVaultStore.setState({ openVaults: s.openVaults.map((v) => (v.id === labId ? { ...v, unlocked: false, lockedReason: 'open_elsewhere' } : v)) });
    }, lab.id);
    await sleep(900);
    rec.note('vs-08-banner-text', await d.page.evaluate(() => document.body.innerText.split('\n').filter((l) => /another device/.test(l))));
    await rec.shot(d, 'vs-08-soft-lock-banner', 'Lab shown as open on another device (state set in the window, no second device)');
  }, d);
}

async function light(ctx, rec) {
  const meta = { size: 'normal', mode: 'light' };
  const d = await launchReviewDevice(ctx, meta, 'vsl', null, { createVault: false });
  const dir = path.dirname(vaultAt(ctx, 'vsl', 'files'));
  await twoVaults(ctx, d, dir);
  await dismissOffers(ctx, d);
  await showHome(ctx, d);
  await rec.shot(d, 'vs-02-home-two-vaults-light', 'Home over two open vaults, light mode');
}

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  const run = createRunContext();
  installSignalHandlers(run);
  const log = (m) => console.log(`[vs] ${m}`);
  log.file = (name) => run.logPath(name);
  const failures = [];
  const rec = recorder(out);
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      for (const [id, fn] of [['dark', dark], ['light', light]]) {
        log(`== ${id}`);
        try {
          await fn(ctx, rec);
        } catch (err) {
          failures.push(`${id}: ${err.message}`);
          log(`FAILED ${id}: ${err.stack ?? err.message}`);
          for (const d of ctx.liveDevices()) await rec.shot(d, `FAIL-${id}`, `failure in ${id}`).catch(() => {});
        } finally {
          for (const d of ctx.liveDevices()) await ctx.quitDevice(d).catch(() => {});
          rec.write();
        }
      }
    } finally {
      await close();
    }
  } catch (err) {
    failures.push(`run stopped: ${err.message}`);
  } finally {
    await run.runCleanup();
  }
  log(`${failures.length} failure(s)`);
  for (const f of failures) log(`  ${f}`);
  return failures.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[vs] ${err.message}`);
    process.exit(2);
  },
);
