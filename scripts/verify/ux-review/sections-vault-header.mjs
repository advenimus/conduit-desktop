#!/usr/bin/env node
// Dark shots of one vault header in three states (not shipped; a UX review). Runs on its own, in local mode, no Appwrite.
// Usage: node scripts/verify/ux-review/sections-vault-header.mjs [--out dir]
// Files: vh-01 .. vh-03 (the vault section, cropped) and the full window of each, 1440x900.

import fs from 'node:fs';
import path from 'node:path';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from '../lib/run-context.mjs';
import { captureWindow } from '../lib/window-capture.mjs';
import { invoke, sleep } from '../lib/ui.mjs';
import { recentRowMenu } from '../lib/startup-flows.mjs';
import { PASSWORD, launchReviewDevice } from './review-kit.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';

const OUT = path.join(REPO, 'docs', 'wayfinder', 'headless-agent', 'build', 'findings', 'vault-header');
const SECTION = '[data-cv-vault-section]';

const geometry = (d) => d.page.evaluate((sel) => {
  const rect = (css) => {
    const r = document.querySelector(`${sel} ${css}`)?.getBoundingClientRect();
    return r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null;
  };
  return { title: rect('[data-cv-vault-title]'), tags: rect('[data-cv-vault-tags]'), controls: rect('[data-cv-vault-controls]') };
}, SECTION);

async function main() {
  const i = process.argv.indexOf('--out');
  const out = path.resolve(i === -1 ? OUT : process.argv[i + 1]);
  fs.mkdirSync(out, { recursive: true });
  const run = createRunContext();
  installSignalHandlers(run);
  const notes = {};
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: (m) => console.log(`[vh] ${m}`) });
    try {
      const d = await launchReviewDevice(ctx, { size: 'normal', mode: 'dark' }, 'vh', null, { createVault: false });
      const file = vaultAt(ctx, 'vh', 'files') + '.conduit';
      await ctx.flows.createVault(d, file, PASSWORD);
      const [{ id }] = (await invoke(d, 'open_vaults_list')).vaults;
      const shot = async (name) => {
        await sleep(600);
        await captureWindow(d, path.join(out, `${name}-window.png`), { method: 'page' });
        await d.page.locator(SECTION).first().screenshot({ path: path.join(out, `${name}.png`) });
        notes[name] = await geometry(d);
        console.log(`[vh] ${name} ${JSON.stringify(notes[name])}`);
      };
      await recentRowMenu(d, file, 'start');
      await ctx.ui.waitFor(() => d.page.evaluate(() => document.body.innerText.includes('Startup')), { label: 'the Startup tag' });
      await invoke(d, 'vault_trust_grant', { vaultId: id, password: PASSWORD });
      await ctx.ui.waitFor(() => d.page.evaluate(() => document.body.innerText.includes('Trusted')), { label: 'the Trusted mark' });
      await shot('vh-01-trusted-startup');
      await invoke(d, 'vault_trust_remove', { vaultId: id });
      await ctx.ui.waitFor(() => d.page.evaluate(() => document.body.innerText.includes('Agents ask first')), { label: 'Agents ask first' });
      await shot('vh-02-agents-ask-first-startup');
      await ctx.flows.lockVault(d);
      await ctx.ui.waitFor(() => d.page.evaluate((s) => document.querySelector(s)?.getAttribute('data-cv-vault-state') === 'locked', SECTION), { label: 'the locked row' });
      await shot('vh-03-locked');
      fs.writeFileSync(path.join(out, 'INDEX-vault-header.json'), JSON.stringify(notes, null, 2));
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
    console.error(`[vh] ${err.stack ?? err.message}`);
    process.exit(2);
  },
);
