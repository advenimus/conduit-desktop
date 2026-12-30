// Trust suite scenario: sites with a certificate nobody trusts, opened from their web entries the way
// a double click does. Electron tells the page about the bad certificate first and the app second. An
// answer given while the page is being told frees the address the app is told next, so what the app
// hears is the sign of that bug: it is wrong every time, while the crash comes only now and then.

import { VAULT_PASSWORD, openEntry, splitRight, withStores } from './restyle-data.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { selfSignedCert } from './self-signed-cert.mjs';
import { htmlPage, startPageServer } from './page-server.mjs';
import { launchTrustDevice, processAlive } from './trust-flows.mjs';
import { invoke, mainEval } from './ui.mjs';
import { viewHome } from './web-host-flows.mjs';

const DEVICE = 'tr28';
// This many sites whose entry ignores certificate errors, then as many that warn.
const OPENS = 4;
const LOAD_TIMEOUT_MS = 15_000;
const SHOW_TIMEOUT_MS = 5_000;
// Long enough for the window to put a page back on screen after a tab change.
const SETTLE_MS = 500;
const WARNING_TITLE = 'Your connection is not private';

function servePath(req, res) {
  // One connection per request, so every load checks the certificate again.
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' });
  res.end(`<!doctype html><link rel="icon" href="data:,"><body><p id="path">${req.url}</p></body>`);
}

/** Only listens: it neither answers nor stops the event, so the app behaves as it does without it. */
function recordCertErrors(device) {
  return mainEval(device, ({ app }) => {
    globalThis.__cvCertErrorUrls = [];
    app.on('certificate-error', (_event, _contents, url) => globalThis.__cvCertErrorUrls.push(url));
  }, undefined, { label: 'record certificate errors' });
}

/** The addresses the app was told about since the last call. */
function takeCertErrors(device) {
  return mainEval(device, () => globalThis.__cvCertErrorUrls.splice(0), undefined, { label: 'read certificate errors' });
}

/** Waits for the certificate error of one load, and checks the address before anything the window shows. */
async function checkAppHeard(ctx, device, url, message) {
  const heard = await ctx.waitFor(async () => {
    if (!processAlive(device)) return 'the app is gone';
    const urls = await takeCertErrors(device);
    return urls.length > 0 && urls;
  }, { timeoutMs: LOAD_TIMEOUT_MS, label: `${message}: the certificate error` });
  ctx.checkEqual(heard, [url], `${message}: the app runs on and Electron tells it the exact address of the site`);
}

function waitForPage(ctx, device, sessionId, url) {
  const { pathname } = new URL(url);
  return ctx.waitFor(
    async () => (await invoke(device, 'web_session_read_content', { sessionId, selector: '#path', format: 'text' })) === pathname,
    { timeoutMs: LOAD_TIMEOUT_MS, label: `${pathname} loads` },
  );
}

/** The app draws the page over its own window, so a page on screen hides the warning. */
async function checkWarningShows(ctx, device, url, message) {
  await ctx.ui.waitForText(device, `The certificate for ${url} is not trusted.`, { timeoutMs: LOAD_TIMEOUT_MS });
  await ctx.ui.sleep(SETTLE_MS);
  ctx.checkEqual((await viewHome(device, url)).home, 'host', `${message}: the page does not cover the warning`);
}

async function leaveTabAndReturn(ctx, device, sessionId, otherId) {
  for (const id of [otherId, sessionId]) {
    await withStores(device, async (sid, s) => {
      const { getAllLeaves } = await import('/src/stores/layoutStore.ts');
      const layout = s.layout.getState();
      layout.setActiveSessionInPane(getAllLeaves(layout.root).find((l) => l.sessionIds.includes(sid)).id, sid);
    }, id, { label: 'bring a tab to the front' });
    await ctx.ui.sleep(SETTLE_MS);
  }
}

async function checkPageShows(ctx, device, url, message) {
  await ctx.waitFor(async () => (await viewHome(device, url)).home === 'main', { timeoutMs: SHOW_TIMEOUT_MS, label: `${message}: the page shows in the window` });
  ctx.check(!(await ctx.ui.bodyText(device)).includes(WARNING_TITLE), `${message}: no warning is up`);
}

async function proceed(ctx, device, sessionId, url, message) {
  await ctx.ui.clickText(device, 'Proceed anyway', { exact: true, selector: 'button' });
  await checkAppHeard(ctx, device, url, message);
  await waitForPage(ctx, device, sessionId, url);
  await checkPageShows(ctx, device, url, message);
}

async function openWithWarning(ctx, device, { entry, url }, n, otherId) {
  const sessionId = await openEntry(device, entry.id);
  await checkAppHeard(ctx, device, url, `warning ${n}`);
  await checkWarningShows(ctx, device, url, `warning ${n}`);
  if (n === 1) {
    await ctx.shot(device, 'certificate-warning');
    await leaveTabAndReturn(ctx, device, sessionId, otherId);
    await checkWarningShows(ctx, device, url, `warning ${n}, back from another tab`);
    ctx.checkEqual(await splitRight(device, sessionId), 'split', 'the tab moves to a new pane');
    await checkWarningShows(ctx, device, url, `warning ${n}, in another pane`);
    await ctx.shot(device, 'certificate-warning-other-pane');
  }

  await proceed(ctx, device, sessionId, url, `accepted ${n}`);
}

/** Goes from a site the user is asked about straight to another one with a certificate of its own. */
async function warnedSiteToAnother(ctx, device, { entry, url }, otherUrl) {
  const sessionId = await openEntry(device, entry.id);
  await checkAppHeard(ctx, device, url, 'the first of two sites');
  await checkWarningShows(ctx, device, url, 'the first of two sites');

  await invoke(device, 'web_session_navigate', { sessionId, url: otherUrl });
  await checkAppHeard(ctx, device, otherUrl, 'the second of two sites');
  await checkWarningShows(ctx, device, otherUrl, 'the second of two sites');
  await ctx.shot(device, 'certificate-warning-second-site');
  await proceed(ctx, device, sessionId, otherUrl, 'the second of two sites, accepted');
}

/** The page itself is fine; the picture in it comes from a site with an untrusted certificate. */
async function pageWithRefusedFile(ctx, device, { entry, url }, fileUrl) {
  const sessionId = await openEntry(device, entry.id);
  await checkAppHeard(ctx, device, fileUrl, 'a file in a page');
  await waitForPage(ctx, device, sessionId, url);
  await ctx.ui.sleep(SETTLE_MS);
  await checkPageShows(ctx, device, url, 'a file in a page');
}

async function openIgnoringErrors(ctx, device, { entry, url }, n) {
  const sessionId = await openEntry(device, entry.id);
  await checkAppHeard(ctx, device, url, `ignored ${n}`);
  await waitForPage(ctx, device, sessionId, url);
  ctx.check(!(await ctx.ui.bodyText(device)).includes(WARNING_TITLE), `ignored ${n}: no warning shows`);
  return sessionId;
}

async function addSite(ctx, device, server, name, config) {
  const url = `${server.url}/${name}`;
  const entry = await ctx.flows.addEntry(device, { name, entry_type: 'web', host: url, port: null, config });
  return { entry, url };
}

export async function untrustedCertificateSite(ctx) {
  const server = await startPageServer(ctx.run, 'stop the untrusted https site', servePath, { tls: selfSignedCert(ctx.run) });
  const other = await startPageServer(ctx.run, 'stop the second untrusted https site', servePath, { tls: selfSignedCert(ctx.run) });
  const fileUrl = `${other.url}/picture.png`;
  const trusted = await startPageServer(ctx.run, 'stop the site with a refused file', htmlPage(`<!doctype html><link rel="icon" href="data:,"><body><p id="path">/with-file</p><img src="${fileUrl}"></body>`));
  const device = await launchTrustDevice(ctx, DEVICE);
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, DEVICE), VAULT_PASSWORD);
  await recordCertErrors(device);

  let trustedId;
  for (let n = 1; n <= OPENS; n += 1) {
    trustedId = await openIgnoringErrors(ctx, device, await addSite(ctx, device, server, `ignores-${n}`, { ignoreCertErrors: true }), n);
    ctx.step(`site ${n} that ignores certificate errors loaded with no warning`);
  }
  for (let n = 1; n <= OPENS; n += 1) {
    await openWithWarning(ctx, device, await addSite(ctx, device, server, `warns-${n}`, {}), n, trustedId);
    ctx.step(`site ${n} showed the warning, and Proceed anyway loaded it`);
  }
  await warnedSiteToAnother(ctx, device, await addSite(ctx, device, server, 'first-of-two', {}), `${other.url}/second-of-two`);
  ctx.step('going from one warned site to a second showed the second one\'s warning, and Proceed anyway loaded it');
  await pageWithRefusedFile(ctx, device, await addSite(ctx, device, trusted, 'with-file', {}), fileUrl);
  ctx.step('a page with a file from an untrusted site stayed on screen with no warning');
  ctx.checkEqual(await ctx.quitDevice(device), 'quit', 'the app quits normally');
}
