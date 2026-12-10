#!/usr/bin/env node
// Footage for the 0.19 What's New picture: a Chat tab on the provider stand-in in the Acme demo vault,
// the user's message, the approval card, and the reply after Once. Real frames of the real app at
// 1440x900 (scale 2); nothing is drawn. Never touches real vaults, accounts or providers.
// Usage: node scripts/verify/capture-whatsnew-chat.mjs --out <dir>

import path from 'node:path';
import { buildForRun, startVite } from './lib/app.mjs';
import { scenarioContext } from './lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers } from './lib/run-context.mjs';
import { onProviderStandIns } from './lib/chat-guard.mjs';
import { createRecorder, launchPromoDevice } from './lib/promo-capture.mjs';
import { createVault, enterLocalMode, waitForScreen } from './lib/flows.mjs';
import { ACME, VAULT_PASSWORD, vaultPath } from './lib/restyle-data.mjs';
import { fillPromo } from './lib/promo-data.mjs';
import { selectOption } from './lib/ui-forms.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const MODE = `${CHAT} select[aria-label="Approval mode"]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const SCENE = 'wn';

function outDirOf(argv) {
  const at = argv.indexOf('--out');
  if (at < 0 || !argv[at + 1]) throw new Error('give --out <dir>, outside the repo');
  return path.resolve(argv[at + 1]);
}

const scene = (ctx, rec) => onProviderStandIns((guardedCtx) => run(guardedCtx, rec))(ctx);

async function run(ctx, rec) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const d = await launchPromoDevice(ctx, 'wn1', 'dark', { env: standIns.env });
  await enterLocalMode(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await ctx.ui.clickSelector(d, CHAT_TAB);
  await ctx.ui.waitForText(d, 'Chat with Claude');
  await selectOption(d, MODE, 'ask');

  const shot = (name, description) => rec.shot(d, { scene: SCENE, name, description, settleMs: 700 });
  await shot('start', 'A new chat, ready for a message');
  await ctx.ui.typeInto(d, MESSAGE_BOX, 'Look at web-01.');
  await shot('typed', 'The message typed, not sent yet');
  await ctx.ui.clickSelector(d, SEND);
  await ctx.ui.waitFor(async () => d.page.evaluate((card) => document.querySelector(card) !== null, CARD), { label: 'the approval card' });
  await shot('approval', 'The approval card: Once, This asset or Deny');
  await ctx.ui.clickText(d, 'Once', { exact: true, selector: `${CARD} button` });
  await ctx.ui.waitFor(async () => d.page.evaluate((chat) => document.querySelectorAll(`${chat} [data-cv-chat-agent]`).length === 1 && document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status') === 'ready', CHAT), { label: 'the reply' });
  await shot('reply', 'The reply after Once');
  if (standIns.claude.state().diverged !== null) throw new Error('the chat did not match the recording');
  await ctx.quitDevice(d);
}

async function main() {
  const out = outDirOf(process.argv.slice(2));
  const run = createRunContext();
  installSignalHandlers(run);
  const log = (m) => console.log(`[whatsnew] ${m}`);
  log.file = (name) => run.logPath(name);
  const rec = createRecorder(out);
  let failure = null;
  try {
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      await scene(ctx, rec);
    } finally {
      await close();
    }
  } catch (err) {
    failure = err;
  } finally {
    await run.runCleanup();
  }
  if (failure) console.error(`[whatsnew] failed: ${failure.stack}`);
  log(`${rec.shots.length} frame(s) in ${out}`);
  return failure ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[whatsnew] ${err.message}`);
    process.exit(2);
  },
);
