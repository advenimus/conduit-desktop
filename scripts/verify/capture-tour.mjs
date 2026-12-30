#!/usr/bin/env node
// The first-run tour videos (src/assets/onboarding/*.webm, used by onboarding-steps.ts): each step's clip
// recorded from a quiet device of the real app driven at a person's pace, in local mode with the fictional
// "Acme Infrastructure" vault or, for the phone, sync and team clips, test users on the local Appwrite. Real
// frames of the real app, cropped to the region the step talks about, with no pointer and nothing drawn (see
// lib/tour-capture.mjs). Never touches real vaults or accounts. The tour shows the clip of the window's mode,
// so every clip is recorded in both: <clip>.webm (dark) and <clip>-light.webm (light). Each scene runs on its
// own devices; a failing one is reported and the others still record.
// Usage: node scripts/verify/capture-tour.mjs [--clip vault,organize,...] [--mode dark,light] [--out <dir>] [--keep <dir>]
//   --mode  which modes to record (default: both)
//   --out   where the .webm files go (default: src/assets/onboarding)
//   --keep  also keep each clip's raw frames and manifest in <dir>/<mode>/<clip>/ (default: deleted)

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
  const modes = (arg('--mode') ?? MODES.join(',')).split(',');
  const badMode = modes.filter((m) => !MODES.includes(m));
  if (badMode.length > 0) throw new Error(`unknown mode ${badMode.join(', ')}; use ${MODES.join(', ')}`);
  return { clips: new Set(clips), modes, out: path.resolve(arg('--out') ?? path.join(REPO, 'src', 'assets', 'onboarding')), keep: arg('--keep') };
}

const MODES = ['dark', 'light'];
/** The file a clip of `mode` is saved as; onboarding-steps.ts imports both. */
export const clipFile = (name, mode) => (mode === 'dark' ? `${name}.webm` : `${name}-${mode}.webm`);

async function main() {
  const { clips, modes, out, keep } = parseArgs(process.argv.slice(2));
  const run = createRunContext();
  installSignalHandlers(run);
  run.onCleanup('delete test users', deleteTestUsers);
  const log = (m) => console.log(`[tour] ${m}`);
  log.file = (name) => run.logPath(name);
  const work = keep ? path.resolve(keep) : run.logPath('tour-recordings');
  const done = [];
  const recordFor = (mode) => (name) => async (d, fn) => {
    const dir = path.join(work, mode, name);
    const rec = await startTourRecording(d, dir);
    try {
      await fn(rec.human);
    } finally {
      await rec.stop();
    }
    const file = clipFile(name, mode);
    const result = await renderTourClip(dir, path.join(out, file));
    done.push({ file, ...result });
    log(`${file}: ${result.seconds.toFixed(1)} s, ${Math.round(result.bytes / 1024)} KB`);
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  };
  let failure = null;
  const failed = [];
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort(), { strict: false });
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      for (const mode of modes) {
        log(`recording in ${mode} mode`);
        const failures = await runTourScenes(ctx, recordFor(mode), clips, mode);
        failed.push(...failures.map((f) => `${clipFile(f.name, mode)}: ${f.error.message}`));
        // The backend scenes name their users by fixed addresses; the next mode makes them again.
        await deleteTestUsers();
      }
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
  for (const line of failed) console.error(`[tour] not recorded: ${line}`);
  const wanted = clips.size * modes.length;
  log(`${done.length} of ${wanted} clip(s) in ${out}, ${Math.round(done.reduce((n, c) => n + c.bytes, 0) / 1024)} KB in all`);
  return failure || done.length < wanted ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[tour] ${err.message}`);
    process.exit(2);
  },
);
