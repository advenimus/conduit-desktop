#!/usr/bin/env node
// The What's New picture of this release and the two chat stills of the first-run tour: a Chat tab on the
// provider stand-in in the Acme demo vault, the user's message and the approval card. Real frames of the
// real app at 1440x900 (scale 2); nothing is drawn. Never touches real vaults, accounts or providers.
// Each mode is recorded, since the app shows the capture of the window's mode:
//   release-notes/v<version>/demo.gif and demo-light.gif (set "hasLightMedia" in the manifest)
//   src/assets/onboarding/chat-start.webp, chat-approval.webp and their -light twins
// Usage: node scripts/verify/capture-whatsnew-chat.mjs [--mode dark,light] [--frames <dir>]
//   --frames  also keep the raw frames in <dir>/<mode>/ (default: deleted)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { buildForRun, startVite } from './lib/app.mjs';
import { scenarioContext } from './lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from './lib/run-context.mjs';
import { onProviderStandIns } from './lib/chat-guard.mjs';
import { createRecorder, launchPromoDevice } from './lib/promo-capture.mjs';
import { createVault, enterLocalMode, waitForScreen } from './lib/flows.mjs';
import { ACME, VAULT_PASSWORD, vaultPath } from './lib/restyle-data.mjs';
import { fillPromo } from './lib/promo-data.mjs';
import { selectChatMode } from './lib/ui-forms.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const SCENE = 'wn';

const MODES = ['dark', 'light'];
const GIF = Object.freeze({ width: 1100, fps: 10, holdS: [2.6, 2.6, 3.8], fadeS: 0.4 });
const STILL_WIDTH = 1440;

function parseArgs(argv) {
  const arg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const modes = (arg('--mode') ?? MODES.join(',')).split(',');
  const bad = modes.filter((m) => !MODES.includes(m));
  if (bad.length > 0) throw new Error(`unknown mode ${bad.join(', ')}; use ${MODES.join(', ')}`);
  return { modes, frames: arg('--frames') };
}

const suffix = (mode) => (mode === 'dark' ? '' : `-${mode}`);
const scene = (ctx, rec, mode) => onProviderStandIns((guardedCtx) => run(guardedCtx, rec, mode))(ctx);

async function run(ctx, rec, mode) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const d = await launchPromoDevice(ctx, `wn${mode[0]}`, mode, { env: standIns.env });
  await enterLocalMode(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await ctx.ui.clickSelector(d, CHAT_TAB);
  await ctx.ui.waitForText(d, 'Chat with Claude');
  await selectChatMode(d, 'ask');

  const shot = (name, description) => rec.shot(d, { scene: SCENE, name, description, settleMs: 700 });
  await shot('start', 'A new chat, ready for a message');
  await ctx.ui.typeInto(d, MESSAGE_BOX, 'Look at web-01.');
  await shot('typed', 'The message typed, not sent yet');
  await ctx.ui.clickSelector(d, SEND);
  await ctx.ui.waitFor(async () => d.page.evaluate((card) => document.querySelector(card) !== null, CARD), { label: 'the approval card' });
  await shot('approval', 'The approval card: Once, This asset or Deny');
  await ctx.quitDevice(d);
}

/** A loop that holds each frame and cross-fades to the next, ending on the last (the approval card). */
function renderGif(frames, out) {
  const inputs = frames.flatMap((f, i) => ['-loop', '1', '-t', String(GIF.holdS[i] + GIF.fadeS), '-i', f]);
  const scale = frames.map((_, i) => `[${i}:v]scale=${GIF.width}:-2:flags=lanczos,fps=${GIF.fps},format=rgb24[s${i}]`);
  let last = 's0';
  let offset = 0;
  const fades = [];
  for (let i = 1; i < frames.length; i++) {
    offset += GIF.holdS[i - 1];
    fades.push(`[${last}][s${i}]xfade=transition=fade:duration=${GIF.fadeS}:offset=${offset.toFixed(2)}[x${i}]`);
    last = `x${i}`;
  }
  const graph = [...scale, ...fades, `[${last}]split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`].join(';');
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', graph, '-loop', '0', out]);
}

async function writeAssets(rec, mode, version, log) {
  const frame = (name) => path.join(rec.outDir, rec.shots.find((s) => s.file.includes(`-${name}.png`)).file);
  const gif = path.join(REPO, 'release-notes', `v${version}`, `demo${suffix(mode)}.gif`);
  fs.mkdirSync(path.dirname(gif), { recursive: true });
  renderGif(['start', 'typed', 'approval'].map(frame), gif);
  log(`${path.relative(REPO, gif)}: ${Math.round(fs.statSync(gif).size / 1024)} KB`);
  for (const [name, still] of [['start', 'chat-start'], ['approval', 'chat-approval']]) {
    const file = path.join(REPO, 'src', 'assets', 'onboarding', `${still}${suffix(mode)}.webp`);
    await sharp(frame(name)).resize(STILL_WIDTH).webp({ quality: 80 }).toFile(file);
    log(`${path.relative(REPO, file)}: ${Math.round(fs.statSync(file).size / 1024)} KB`);
  }
}

async function main() {
  const { modes, frames } = parseArgs(process.argv.slice(2));
  const version = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version.replace(/-.*$/, '');
  const run = createRunContext();
  installSignalHandlers(run);
  const log = (m) => console.log(`[whatsnew] ${m}`);
  log.file = (name) => run.logPath(name);
  const work = frames ? path.resolve(frames) : run.logPath('whatsnew-frames');
  let failure = null;
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      for (const mode of modes) {
        const rec = createRecorder(path.join(work, mode));
        await scene(ctx, rec, mode);
        await writeAssets(rec, mode, version, log);
      }
    } finally {
      await close();
    }
  } catch (err) {
    failure = err;
  } finally {
    await run.runCleanup();
    if (!frames) fs.rmSync(work, { recursive: true, force: true });
  }
  if (failure) console.error(`[whatsnew] failed: ${failure.stack}`);
  return failure ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[whatsnew] ${err.message}`);
    process.exit(2);
  },
);
