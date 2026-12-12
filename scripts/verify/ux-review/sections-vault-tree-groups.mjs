#!/usr/bin/env node
// Dark shots of two open vaults with nested folders, at normal and minimum panel width (not shipped; a UX review). Runs on its own, in local mode, no Appwrite.
// Usage: node scripts/verify/ux-review/sections-vault-tree-groups.mjs [--out dir]
// Files: vt-01-normal, vt-02-minimum (the vault list, cropped) and each full window, 1440x900.

import fs from 'node:fs';
import path from 'node:path';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from '../lib/run-context.mjs';
import { captureWindow } from '../lib/window-capture.mjs';
import { invoke, sleep, waitFor } from '../lib/ui.mjs';
import { PASSWORD, launchReviewDevice } from './review-kit.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';

const OUT = path.join(REPO, 'docs', 'wayfinder', 'headless-agent', 'build', 'findings', 'vault-tree-groups');
const SECTIONS = '[data-cv-vault-sections]';
const RESIZE = '[data-cv-pane-resize]';

async function openVaults(d) {
  return (await invoke(d, 'open_vaults_list')).vaults;
}

async function folder(d, vaultId, name, parent) {
  return invoke(d, 'folder_create', { vaultId, name, ...(parent ? { parent_id: parent.id } : {}) });
}

async function entry(d, vaultId, name, type, host, parent) {
  return invoke(d, 'entry_create', { vaultId, name, entry_type: type, ...(host ? { host } : {}), ...(parent ? { folder_id: parent.id } : {}) });
}

async function fillWork(d, id) {
  const prod = await folder(d, id, 'Production', null);
  const web = await folder(d, id, 'Web servers', prod);
  const deep = await folder(d, id, 'Customer Portal Eastern Region Failover', web);
  await entry(d, id, 'web-01', 'ssh', '10.0.0.11', web);
  await entry(d, id, 'portal-failover-db-with-a-long-name-01', 'ssh', '10.0.0.12', deep);
  await entry(d, id, 'DC-01', 'rdp', '10.0.10.5', prod);
  const staging = await folder(d, id, 'Staging', null);
  await entry(d, id, 'stage-01', 'ssh', '10.0.1.11', staging);
  await entry(d, id, 'Grafana', 'ssh', '10.0.0.30', null);
}

async function fillLab(d, id) {
  const net = await folder(d, id, 'Network', null);
  const sw = await folder(d, id, 'Switches', net);
  await entry(d, id, 'core-sw-1', 'ssh', '10.9.0.2', sw);
  await entry(d, id, 'lab-gpu', 'ssh', '10.9.0.4', null);
  await entry(d, id, 'Mac mini', 'vnc', '10.9.0.20', null);
}

async function main() {
  const i = process.argv.indexOf('--out');
  const out = path.resolve(i === -1 ? OUT : process.argv[i + 1]);
  fs.mkdirSync(out, { recursive: true });
  const run = createRunContext();
  installSignalHandlers(run);
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: (m) => console.log(`[vt] ${m}`) });
    try {
      const d = await launchReviewDevice(ctx, { size: 'normal', mode: 'dark' }, 'vt', null, { createVault: false });
      await ctx.flows.createVault(d, vaultAt(ctx, 'vt', 'work').replace('Vault.conduit', 'Work.conduit'), PASSWORD);
      await invoke(d, 'vault_create', { filePath: vaultAt(ctx, 'vt', 'lab').replace('Vault.conduit', 'Lab.conduit'), masterPassword: PASSWORD });
      await waitFor(async () => (await openVaults(d)).length === 2, { label: 'two vaults open' });
      const vaults = await openVaults(d);
      await fillWork(d, vaults[0].id);
      await fillLab(d, vaults[1].id);
      await ctx.flows.refreshEntries(d);
      await d.page.evaluate(() => document.querySelectorAll('[data-cv-vault-toggle][aria-expanded=false]').forEach((b) => b.click()));
      // Open every folder so the deepest level shows.
      for (let n = 0; n < 4; n += 1) {
        await d.page.evaluate(() => document.querySelectorAll('[data-cv-vault-body] [aria-expanded=false]').forEach((r) => r.click()));
        await sleep(300);
      }
      const shot = async (name) => {
        await sleep(600);
        await captureWindow(d, path.join(out, `${name}-window.png`), { method: 'page' });
        await d.page.locator(SECTIONS).first().screenshot({ path: path.join(out, `${name}.png`) });
        const clipped = await d.page.evaluate(() => [...document.querySelectorAll('[data-cv-vault-body]')].map((b) => b.scrollWidth > b.clientWidth + 1));
        console.log(`[vt] ${name} horizontal overflow per vault: ${JSON.stringify(clipped)}`);
      };
      await shot('vt-01-normal');
      const handle = await d.page.locator(RESIZE).first().boundingBox();
      await d.page.mouse.move(handle.x + 4, handle.y + 200);
      await d.page.mouse.down();
      await d.page.mouse.move(handle.x + 400, handle.y + 200, { steps: 10 });
      await d.page.mouse.up();
      await shot('vt-02-minimum');
      await ctx.quitDevice(d).catch(() => {});
    } finally {
      await close();
    }
  } finally {
    await run.runCleanup();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`[vt] ${err.stack ?? err.message}`);
    process.exit(2);
  },
);
