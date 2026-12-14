#!/usr/bin/env node
// The first-run tour videos (src/assets/onboarding/*.webm, used by onboarding-steps.ts): each step's clip
// recorded from a quiet device of the real app driven at a person's pace, in local mode with the fictional
// "Acme Infrastructure" vault or, for sync and team clips, test users on the local Appwrite. Real frames of
// the real app; only the pointer is drawn (see lib/tour-capture.mjs). Never touches real vaults or accounts.
// Usage: node scripts/verify/capture-tour.mjs [--clip vault,organize,...] [--out <dir>] [--keep <dir>]
//   --out   where the .webm files go (default: src/assets/onboarding)
//   --keep  also keep each clip's raw frames and manifest in <dir>/<clip>/ (default: deleted)

import fs from 'node:fs';
import path from 'node:path';
import { buildForRun, startVite } from './lib/app.mjs';
import { scenarioContext } from './lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from './lib/run-context.mjs';
import { deleteTestUsers } from './lib/backend.mjs';
import { renderTourClip, startTourRecording } from './lib/tour-capture.mjs';
import { runTourScenes, TOUR_CLIPS } from './lib/tour-scenes.mjs';

function parseArgs(argv) {
  const arg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const clips = (arg('--clip') ?? TOUR_CLIPS.join(',')).split(',');
  const unknown = clips.filter((c) => !TOUR_CLIPS.includes(c));
  if (unknown.length > 0) throw new Error(`unknown clip ${unknown.join(', ')}; use ${TOUR_CLIPS.join(', ')}`);
  return { clips: new Set(clips), out: path.resolve(arg('--out') ?? path.join(REPO, 'src', 'assets', 'onboarding')), keep: arg('--keep') };
}

async function main() {
  const { clips, out, keep } = parseArgs(process.argv.slice(2));
  const run = createRunContext();
  installSignalHandlers(run);
  run.onCleanup('delete test users', deleteTestUsers);
  const log = (m) => console.log(`[tour] ${m}`);
  log.file = (name) => run.logPath(name);
  const work = keep ? path.resolve(keep) : run.logPath('tour-recordings');
  const done = [];
  const recordFor = (name) => async (d, fn) => {
    const dir = path.join(work, name);
    const rec = await startTourRecording(d, dir);
    try {
      await fn(rec.human);
    } finally {
      await rec.stop();
    }
    if (!clips.has(name)) return;
    const result = await renderTourClip(dir, path.join(out, `${name}.webm`));
    done.push({ name, ...result });
    log(`${name}.webm: ${result.seconds.toFixed(1)} s, ${Math.round(result.bytes / 1024)} KB`);
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  };
  let failure = null;
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      await runTourScenes(ctx, recordFor, clips);
    } finally {
      await close();
    }
  } catch (err) {
    failure = err;
  } finally {
    await run.runCleanup();
    if (!keep) fs.rmSync(work, { recursive: true, force: true });
  }
  if (failure) console.error(`[tour] failed: ${failure.stack}`);
  log(`${done.length} of ${clips.size} clip(s) in ${out}`);
  return failure || done.length < clips.size ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[tour] ${err.message}`);
    process.exit(2);
  },
);
