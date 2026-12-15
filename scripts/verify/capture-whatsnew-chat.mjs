#!/usr/bin/env node
// The What's New picture of this release and the two chat stills of the first-run tour: a Chat tab on the
// provider stand-in in the Acme demo vault, the user's message and the approval card. Real frames of the
// real app at 1440x900 (scale 2). The tour stills come from a second pass on a tour device (720x640, as the tour
// clips), cut around the new chat's start and around the message and its approval card (lib/tour-capture.mjs
// regionAround); nothing is drawn on them. Never touches real vaults, accounts or providers.
// Each mode is recorded, since the app shows the capture of the window's mode:
//   release-notes/v<version>/demo.gif and demo-light.gif (set "hasLightMedia" in the manifest)
//   src/assets/onboarding/chat-start.webp, chat-approval.webp and their -light twins
// Usage: node scripts/verify/capture-whatsnew-chat.mjs [--mode dark,light] [--frames <dir>] [--tour-only]
//   --frames     also keep the raw frames in <dir>/<mode>/ (default: deleted)
//   --tour-only  write only the tour stills and leave the What's New picture as it is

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
import { CLIP, launchTourDevice, regionAround, unionBox } from './lib/tour-capture.mjs';
import { sleep, withTimeout } from './lib/ui.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const SCENE = 'wn';

const MODES = ['dark', 'light'];
const GIF = Object.freeze({ width: 1100, fps: 10, holdS: [2.6, 2.6, 3.8], fadeS: 0.4 });

function parseArgs(argv) {
  const arg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const modes = (arg('--mode') ?? MODES.join(',')).split(',');
  const bad = modes.filter((m) => !MODES.includes(m));
  if (bad.length > 0) throw new Error(`unknown mode ${bad.join(', ')}; use ${MODES.join(', ')}`);
  return { modes, frames: arg('--frames'), tourOnly: argv.includes('--tour-only') };
}

const suffix = (mode) => (mode === 'dark' ? '' : `-${mode}`);

/**
 * The chat on a new device made by `launch`: a new chat, the message typed, then sent and the approval card.
 * `onShot(name, d)` runs at each of the three moments.
 */
async function chatScene(ctx, mode, launch, onShot) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const d = await launch(ctx, `wn${mode[0]}`, mode, { env: standIns.env });
  await enterLocalMode(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await ctx.ui.clickSelector(d, CHAT_TAB);
  await ctx.ui.waitForText(d, 'Chat with Claude');
  await selectChatMode(d, 'ask');
  await onShot('start', d);
  await ctx.ui.typeInto(d, MESSAGE_BOX, 'Look at web-01.');
  await onShot('typed', d);
  await ctx.ui.clickSelector(d, SEND);
  await ctx.ui.waitFor(async () => d.page.evaluate((card) => document.querySelector(card) !== null, CARD), { label: 'the approval card' });
  await onShot('approval', d);
  await ctx.quitDevice(d);
}
const guarded = (fn) => (ctx) => onProviderStandIns(fn)(ctx);

const DESCRIPTIONS = { start: 'A new chat, ready for a message', typed: 'The message typed, not sent yet', approval: 'The approval card: Once, This asset or Deny' };

/** The What's New frames: the whole 1440x900 window at each moment. */
function whatsNewScene(ctx, rec, mode) {
  return guarded((g) => chatScene(g, mode, launchPromoDevice, (name, d) => rec.shot(d, { scene: SCENE, name, description: DESCRIPTIONS[name], settleMs: 700 })))(ctx);
}

/** The elements each tour still is cut around: the new chat's start, and the message with its approval card. */
const STILL_TARGETS = {
  start: (chat) => [chat.getByRole('heading', { name: /^Chat with / }), chat.getByLabel('Provider'), chat.getByRole('button', { name: 'Start in a terminal instead' })],
  approval: (chat) => [chat.getByText('Look at web-01.', { exact: true }), chat.locator('[data-cv-chat-question]')],
};
const STILL_FILES = { start: 'chat-start', approval: 'chat-approval' };

/** The two tour stills, from a tour device (lib/tour-capture.mjs), each cut to the region around its elements. */
function tourStillsScene(ctx, mode, log) {
  return guarded((g) => chatScene(g, mode, launchTourDevice, async (name, d) => {
    if (!STILL_TARGETS[name]) return;
    await sleep(700);
    const boxes = await Promise.all(STILL_TARGETS[name](d.page.locator(CHAT)).map(async (l) => {
      const b = await l.first().boundingBox({ timeout: 10_000 });
      if (!b) throw new Error(`whatsnew: no box for ${String(l)}`);
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    }));
    const r = regionAround(unionBox(boxes));
    const scale = await d.page.evaluate(() => window.devicePixelRatio);
    const png = await withTimeout(d.page.screenshot({ scale: 'device' }), 20_000, `${d.name}: screenshot ${name}`);
    const file = path.join(REPO, 'src', 'assets', 'onboarding', `${STILL_FILES[name]}${suffix(mode)}.webp`);
    const region = { left: Math.round(r.x * scale), top: Math.round(r.y * scale), width: Math.round(r.w * scale), height: Math.round(r.h * scale) };
    await sharp(png).extract(region).resize(CLIP.width, CLIP.height).webp({ quality: 82 }).toFile(file);
    log(`${path.relative(REPO, file)}: ${Math.round(fs.statSync(file).size / 1024)} KB`);
  }))(ctx);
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

function writeGif(rec, mode, version, log) {
  const frame = (name) => path.join(rec.outDir, rec.shots.find((s) => s.file.includes(`-${name}.png`)).file);
  const gif = path.join(REPO, 'release-notes', `v${version}`, `demo${suffix(mode)}.gif`);
  fs.mkdirSync(path.dirname(gif), { recursive: true });
  renderGif(['start', 'typed', 'approval'].map(frame), gif);
  log(`${path.relative(REPO, gif)}: ${Math.round(fs.statSync(gif).size / 1024)} KB`);
}

async function main() {
  const { modes, frames, tourOnly } = parseArgs(process.argv.slice(2));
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
        if (!tourOnly) {
          const rec = createRecorder(path.join(work, mode));
          await whatsNewScene(ctx, rec, mode);
          writeGif(rec, mode, version, log);
        }
        await tourStillsScene(ctx, mode, log);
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
