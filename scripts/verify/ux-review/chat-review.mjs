#!/usr/bin/env node
// Walks the chat area on the provider stand-ins and saves screenshots (not shipped; a UX review).
// Usage: node scripts/verify/ux-review/chat-review.mjs --size normal|small --mode light|dark [--only a,b] [--out dir]
// No Appwrite: every device runs in local mode. Real Claude Code and Codex are never started.

import path from 'node:path';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from '../lib/run-context.mjs';
import { recorder } from './review-kit.mjs';
import { SECTIONS } from './sections.mjs';

function parseArgs(argv) {
  const get = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i === -1 ? fallback : argv[i + 1];
  };
  return {
    sizes: get('size', 'normal').split(','),
    modes: get('mode', 'light,dark').split(','),
    only: get('only', '')?.split(',').filter(Boolean),
    out: path.resolve(get('out', path.join(REPO, '.verify', 'ux-review-chat'))),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const run = createRunContext();
  installSignalHandlers(run);
  const log = (m) => console.log(`[ux] ${m}`);
  log.file = (name) => run.logPath(name);
  const failures = [];
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      for (const size of args.sizes) {
        for (const mode of args.modes) {
          const rec = recorder({ outDir: args.out, mode, size });
          for (const section of SECTIONS) {
            if (args.only.length > 0 && !args.only.includes(section.id)) continue;
            log(`== ${size} ${mode}: ${section.id}`);
            try {
              await section.run(ctx, rec);
            } catch (err) {
              failures.push(`${size} ${mode} ${section.id}: ${err.message}`);
              log(`FAILED ${section.id}: ${err.message}`);
              for (const d of ctx.liveDevices()) await rec.shot(d, `FAIL-${section.id}`, `failure in ${section.id}`).catch(() => {});
            } finally {
              for (const d of ctx.liveDevices()) await ctx.quitDevice(d).catch(() => {});
              rec.write();
            }
          }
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
    console.error(`[ux] ${err.message}`);
    process.exit(2);
  },
);
