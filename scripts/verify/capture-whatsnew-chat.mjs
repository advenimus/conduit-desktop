#!/usr/bin/env node
// The What's New picture of this release and the two chat stills of the first-run tour: a Chat tab on the
// provider stand-in in the Acme demo vault, the user's message and the approval card. Real frames of a tour
// device (720x640 at scale 2, lib/tour-capture.mjs), each cut at 1:1 around real elements (regionAround) to the
// size of the slot it plays in: What's New's media slot for the picture, the tour's column for the stills.
// Nothing is drawn. Never touches real vaults, accounts or providers.
// Each mode is recorded, since the app shows the capture of the window's mode:
//   release-notes/v<version>/demo.gif and demo-light.gif (set "hasLightMedia" in the manifest)
//   src/assets/onboarding/chat-start.webp, chat-approval.webp and their -light twins
// Usage: node scripts/verify/capture-whatsnew-chat.mjs [--mode dark,light] [--frames <dir>] [--tour-only]
//   --frames     also keep the What's New frames in <dir>/<mode>/ (default: deleted)
//   --tour-only  write only the tour stills and leave the What's New picture as it is

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { buildForRun, startVite } from './lib/app.mjs';
import { scenarioContext } from './lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, REPO } from './lib/run-context.mjs';
import { onProviderStandIns } from './lib/chat-guard.mjs';
import { createVault, enterLocalMode, waitForScreen } from './lib/flows.mjs';
import { ACME, VAULT_PASSWORD, vaultPath } from './lib/restyle-data.mjs';
import { fillPromo } from './lib/promo-data.mjs';
import { launchTourDevice, REGION, regionAround, unionBox } from './lib/tour-capture.mjs';
import { sleep, withTimeout } from './lib/ui.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';

const MODES = ['dark', 'light'];
// ReleaseCard's media slot in the 896px What's New dialog: 11 of 20 parts of 792px (896 less 64 padding and the
// 40 gap), at 16:9. The picture is twice that, for Retina screens.
const WHATS_NEW_SLOT = Object.freeze({ w: 436, h: 245 });
const GIF = Object.freeze({ width: WHATS_NEW_SLOT.w * 2, fps: 10, holdS: [2.6, 2.6, 3.8], fadeS: 0.4 });

function parseArgs(argv) {
  const arg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const modes = (arg('--mode') ?? MODES.join(',')).split(',');
  const bad = modes.filter((m) => !MODES.includes(m));
  if (bad.length > 0) throw new Error(`unknown mode ${bad.join(', ')}; use ${MODES.join(', ')}`);
  return { modes, frames: arg('--frames'), tourOnly: argv.includes('--tour-only') };
}

const suffix = (mode) => (mode === 'dark' ? '' : `-${mode}`);

/**
 * The chat on a tour device: a new chat, the message typed, then sent and the approval card. `onShot(name, d)`
 * runs at each of the three moments.
 */
async function chatScene(ctx, mode, onShot) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const d = await launchTourDevice(ctx, `wn${mode[0]}`, mode, { env: standIns.env });
  await enterLocalMode(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await pointerClick(d, d.page.locator(CHAT_TAB));
  await ctx.ui.waitForText(d, 'Chat with Claude');
  await pointerClick(d, d.page.locator(`${CHAT} button[data-cv-chat-mode-button]`));
  await pointerClick(d, d.page.locator('[data-cv-chat-mode-menu] [data-cv-chat-mode-option="ask"]'));
  await onShot('start', d);
  await pointerClick(d, d.page.locator(MESSAGE_BOX));
  await d.page.keyboard.type('Look at web-01.', { delay: 20 });
  await onShot('typed', d);
  await pointerClick(d, d.page.locator(SEND));
  await ctx.ui.waitFor(async () => d.page.evaluate((card) => document.querySelector(card) !== null, CARD), { label: 'the approval card' });
  // The one-time rewind tip under the card would show half cut in What's New's short slot; the person closes it.
  await pointerClick(d, d.page.getByRole('button', { name: 'Close tip' }));
  await onShot('approval', d);
  await ctx.quitDevice(d);
}
const guarded = (fn) => (ctx) => onProviderStandIns(fn)(ctx);

/** A real pointer click in the middle of `locator`: a DOM click would leave focus rings a pointer never shows. */
async function pointerClick(d, locator) {
  const box = await locator.first().boundingBox({ timeout: 15_000 });
  if (!box) throw new Error(`whatsnew: no box for ${String(locator)}`);
  await d.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(400);
}

/**
 * The elements each moment is cut around: the new chat's start, the composer with the typed message, and the
 * message with its approval card. Stills go to the tour, every moment to the What's New picture.
 */
const TARGETS = {
  start: (chat) => [chat.getByRole('heading', { name: /^Chat with / }), chat.getByLabel('Provider'), chat.getByRole('button', { name: 'Start in a terminal instead' })],
  typed: (chat) => [chat.getByRole('textbox', { name: 'Message' }), chat.getByRole('button', { name: 'Send' })],
  // The chat's title says the same words, so the message is the last match.
  approval: (chat) => [chat.getByText('Look at web-01.', { exact: true }).last(), chat.locator('[data-cv-chat-question]')],
};
const STILL_FILES = { start: 'chat-start', approval: 'chat-approval' };

async function cut(png, r, scale, size) {
  const region = { left: Math.round(r.x * scale), top: Math.round(r.y * scale), width: Math.round(r.w * scale), height: Math.round(r.h * scale) };
  return sharp(png).extract(region).resize(size.w * 2, size.h * 2);
}

/** One mode: the tour stills always, the What's New frames into `frameDir` unless it is null. */
function captureMode(ctx, mode, log, frameDir) {
  return guarded((g) => chatScene(g, mode, async (name, d) => {
    await sleep(700);
    const boxes = await Promise.all(TARGETS[name](d.page.locator(CHAT)).map(async (l) => {
      const b = await l.first().boundingBox({ timeout: 10_000 });
      if (!b) throw new Error(`whatsnew: no box for ${String(l)}`);
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    }));
    const box = unionBox(boxes);
    const scale = await d.page.evaluate(() => window.devicePixelRatio);
    const png = await withTimeout(d.page.screenshot({ scale: 'device' }), 20_000, `${d.name}: screenshot ${name}`);
    if (STILL_FILES[name]) {
      const file = path.join(REPO, 'src', 'assets', 'onboarding', `${STILL_FILES[name]}${suffix(mode)}.webp`);
      await (await cut(png, regionAround(box), scale, REGION)).webp({ quality: 82 }).toFile(file);
      log(`${path.relative(REPO, file)}: ${Math.round(fs.statSync(file).size / 1024)} KB`);
    }
    if (frameDir) {
      fs.mkdirSync(frameDir, { recursive: true });
      // The composer sits at the window's foot: line the region up with its bottom so nothing above is half cut.
      const place = name === 'typed' ? { size: WHATS_NEW_SLOT, y: 'end', pad: 12 } : { size: WHATS_NEW_SLOT };
      await (await cut(png, regionAround(box, place), scale, WHATS_NEW_SLOT)).png().toFile(path.join(frameDir, `${name}.png`));
    }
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

function writeGif(frameDir, mode, version, log) {
  const gif = path.join(REPO, 'release-notes', `v${version}`, `demo${suffix(mode)}.gif`);
  fs.mkdirSync(path.dirname(gif), { recursive: true });
  renderGif(['start', 'typed', 'approval'].map((name) => path.join(frameDir, `${name}.png`)), gif);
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
        const frameDir = tourOnly ? null : path.join(work, mode);
        await captureMode(ctx, mode, log, frameDir);
        if (frameDir) writeGif(frameDir, mode, version, log);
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
