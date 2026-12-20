// Trust suite scenario: a web session keeps running, and can be read and screenshotted, with the
// window closed to the tray. No vault is open, so closing the window locks nothing and closes no
// session; what is tested is where the page lives and whether it keeps working.

import { closeToTray, launchTrustDevice, processAlive, reopenFromTray, trayState } from './trust-flows.mjs';
import { counterPage, hostCost, openWebSession, readCounter, saveSessionShot, sessionScreenshot, viewHome } from './web-host-flows.mjs';

// The page counts ten times a second; over this wait a throttled page manages a few ticks at most.
const RUN_WAIT_MS = 3_000;
const MIN_TICKS = 20;

async function keepsRunning(ctx, device, sessionId, label) {
  const before = await readCounter(device, sessionId);
  const firstShot = await sessionScreenshot(device, sessionId);
  await ctx.ui.sleep(RUN_WAIT_MS);
  const after = await readCounter(device, sessionId);
  const secondShot = await sessionScreenshot(device, sessionId);
  ctx.check(after - before >= MIN_TICKS, `${label}: the page keeps running at full speed (${after - before} ticks in ${RUN_WAIT_MS / 1000} s)`);
  ctx.check(firstShot.ok && secondShot.ok, `${label}: screenshots work (${firstShot.text || 'ok'} / ${secondShot.text || 'ok'})`);
  ctx.check(firstShot.image !== secondShot.image, `${label}: the second screenshot shows the page moved on`);
  return { after, image: secondShot.image };
}

export async function webSessionWithWindowClosed(ctx) {
  const device = await launchTrustDevice(ctx, 'tr4');
  await ctx.flows.enterLocalMode(device);
  const page = await counterPage(ctx, 'tr4');
  const sessionId = await openWebSession(device, page.url);
  await ctx.waitFor(async () => (await viewHome(device, page.url)).home === 'main', { timeoutMs: 15_000, label: 'the page shows in the window' });
  await ctx.waitFor(async () => (await readCounter(device, sessionId)) > 0, { timeoutMs: 15_000, label: 'the page loads' });
  ctx.step('the user opened a web page in the window');
  saveSessionShot(ctx, (await keepsRunning(ctx, device, sessionId, 'window open')).image, 'tr4-page-window-open');

  await closeToTray(device);
  ctx.check(processAlive(device), 'the app keeps running after its window closes');
  ctx.checkEqual((await trayState(device)).visible, false, 'the window is hidden');
  const parked = await viewHome(device, page.url);
  ctx.checkEqual([parked.home, parked.visible], ['host', false], 'the page waits in the hidden session host, not in the hidden window');
  const closed = await keepsRunning(ctx, device, sessionId, 'window closed');
  saveSessionShot(ctx, closed.image, 'tr4-page-window-closed');
  ctx.step('window closed to the tray: the page was read and screenshotted, and kept running');

  const hiddenPage = await counterPage(ctx, 'tr4 hidden');
  const hiddenId = await openWebSession(device, hiddenPage.url);
  await ctx.waitFor(async () => (await viewHome(device, hiddenPage.url)).home === 'host', { timeoutMs: 15_000, label: 'the session opened with the window closed lives in the host' });
  await ctx.waitFor(async () => (await readCounter(device, hiddenId)) > 0, { timeoutMs: 15_000, label: 'the page opened with the window closed loads' });
  await keepsRunning(ctx, device, hiddenId, 'opened with the window closed');
  ctx.step('a session opened while the window was closed works in the host');

  await ctx.ui.sleep(5_000);
  const cost = await hostCost(device);
  ctx.check(cost.host !== null, `the host window has its own page process: ${JSON.stringify(cost)}`);
  ctx.step(`idle host window: ${cost.host?.mb} MB, ${cost.host?.cpu}% CPU; pages: ${cost.pages.map((p) => `${p.mb} MB ${p.cpu}%`).join(', ')}`);

  ctx.step(`reopened through the ${await reopenFromTray(device)}`);
  await ctx.waitFor(async () => (await viewHome(device, page.url)).home === 'main', { timeoutMs: 10_000, label: 'the page shows in the window again' });
  ctx.checkEqual((await viewHome(device, hiddenPage.url)).home, 'main', 'the session opened while closed shows when the window opens, as the app asked');
  const reopened = await keepsRunning(ctx, device, sessionId, 'window reopened');
  saveSessionShot(ctx, reopened.image, 'tr4-page-window-reopened');
  ctx.check(reopened.after > closed.after, 'the reopened window shows the same page, still counting');
  ctx.step('reopened: the same page is back in the window, live');

  ctx.checkEqual(await ctx.quitDevice(device), 'quit', 'the app quits normally with sessions in the host');
  ctx.step('quit with two web sessions open');
}
