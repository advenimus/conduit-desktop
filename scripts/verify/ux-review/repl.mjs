#!/usr/bin/env node
// UX review driver (not shipped). Starts one device in a colour mode and window size, signed in as a
// Pro or Team test user, then runs section modules dropped into <cmdDir> one at a time, so one device
// can be driven step by step. Each section is `export default async (h) => ...` (see ./sections).
// Usage: node scripts/verify/ux-review/repl.mjs --mode light|dark --size normal|small --user pro|team|local [--cmd <dir>]
// Control files in <cmdDir>: `<name>.run` (holding a section path relative to this folder) runs it and writes `<name>.out`; `quit` ends the run.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, VERIFY_DIR } from '../lib/run-context.mjs';
import { deleteTestUsers, ensureLocalAppwrite } from '../lib/backend.mjs';
import { startTestSite } from '../lib/restyle-data.mjs';
import { launchInMode } from '../lib/restyle-flows.mjs';
import { captureWindow } from '../lib/window-capture.mjs';
import { mainEval, sleep } from '../lib/ui.mjs';

export const SIZES = Object.freeze({ normal: [1440, 900], small: [1024, 700] });

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

export async function resizeWindow(d, [width, height]) {
  await mainEval(d, ({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getMinimumSize()[0] === 1024);
    win.setContentSize(size[0], size[1]);
    return win.getContentSize();
  }, [width, height], { label: 'resize' });
  await sleep(500);
}

async function main() {
  const mode = arg('mode', 'light');
  const size = arg('size', 'normal');
  const userKind = arg('user', 'pro');
  const cmdDir = path.resolve(arg('cmd', path.join(VERIFY_DIR, 'ux-cmd')));
  const outDir = path.join(VERIFY_DIR, 'ux-review', `${mode}-${size}`);
  fs.mkdirSync(cmdDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(cmdDir)) fs.rmSync(path.join(cmdDir, f), { force: true });
  const run = createRunContext();
  installSignalHandlers(run);
  run.onCleanup('delete test users', deleteTestUsers);
  const log = (m) => console.log(`[ux] ${m}`);
  log.file = (name) => run.logPath(name);
  try {
    await ensureLocalAppwrite(log);
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const site = await startTestSite(run);
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      const user = await ctx.createUser(userKind === 'team' ? 'team' : 'pro');
      const team = userKind === 'team' ? await ctx.createTeam(user, { name: 'Northwind IT' }) : null;
      const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'], codex: ['stream-reply'] });
      const d = await launchInMode(ctx, 'ux', mode, { env: standIns.env });
      await resizeWindow(d, SIZES[size]);
      let seq = 0;
      const h = {
        ctx, d, user, team, site, standIns, run, mode, size, outDir,
        async shot(name, { overlays } = {}) {
          seq += 1;
          const file = path.join(outDir, `${String(seq).padStart(2, '0')}-${name}.png`);
          await sleep(400);
          await captureWindow(d, file, { method: 'page', ...(overlays ? { overlays } : {}) });
          log(`shot ${path.basename(file)}`);
          return file;
        },
      };
      fs.writeFileSync(path.join(cmdDir, 'ready'), 'ready');
      log(`ready (${mode} ${size}); commands in ${cmdDir}`);
      const done = new Set();
      for (;;) {
        if (fs.existsSync(path.join(cmdDir, 'quit'))) break;
        const next = fs.readdirSync(cmdDir).filter((f) => f.endsWith('.run') && !done.has(f)).sort()[0];
        if (!next) {
          await sleep(300);
          continue;
        }
        done.add(next);
        const base = next.slice(0, -4);
        let out;
        try {
          const target = path.resolve(path.dirname(new URL(import.meta.url).pathname), fs.readFileSync(path.join(cmdDir, next), 'utf8').trim());
          const mod = await import(`${pathToFileURL(target).href}?t=${Date.now()}`);
          out = { ok: true, value: (await mod.default(h)) ?? null };
        } catch (err) {
          out = { ok: false, error: String(err.stack ?? err).slice(0, 3000) };
        }
        fs.writeFileSync(path.join(cmdDir, `${base}.out`), JSON.stringify(out, null, 2));
      }
    } finally {
      await close();
    }
  } finally {
    await run.runCleanup();
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(`[ux] ${err.stack ?? err}`);
  process.exit(2);
});
