// Web sessions and the hidden session host: a local page that counts, where a session's view lives
// (the main window, the hidden host, or no window), and what the host costs.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { invoke, mainEval } from './ui.mjs';

const COUNTER_PAGE = '<!doctype html><title>Live counter</title><body style="margin:0;background:#1d6b3a;color:#fff;font:48px sans-serif">'
  + '<div id="n">0</div><script>let n=0;setInterval(()=>{n++;document.getElementById("n").textContent=String(n)},100)</script></body>';

/** A local page whose number goes up ten times a second. Stopped when the scenario ends. */
export async function counterPage(ctx, label) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(COUNTER_PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const stop = ctx.run.onCleanup(`stop counter page (${label})`, () => new Promise((resolve) => server.close(resolve)));
  return { url, stop };
}

/**
 * Opens `url` as a web session through the calls the app's web tab makes (create, then the view at
 * the tab's bounds). The tab itself is left out. With `vaultId` and `entryId` the session is the
 * one opened from that vault's web entry. Returns the session id.
 */
export async function openWebSession(device, url, { vaultId, entryId } = {}) {
  const sessionId = await invoke(device, 'web_session_create', { url, vaultId, entryId });
  await invoke(device, 'web_session_create_webview', { sessionId, x: 300, y: 80, width: 900, height: 600 });
  return sessionId;
}

/**
 * Where the view showing `pageUrl` lives: 'main' (the app window), 'host' (a hidden window that is
 * not the app window), or 'none'. Also whether that window is visible and how many windows exist.
 */
export function viewHome(device, pageUrl) {
  return mainEval(device, ({ BrowserWindow }, { appUrl, page }) => {
    const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
    for (const win of windows) {
      const holds = win.contentView.children.some((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(page));
      if (!holds) continue;
      const home = win.webContents.getURL() === appUrl ? 'main' : 'host';
      return { home, visible: win.isVisible(), windows: windows.length };
    }
    return { home: 'none', visible: false, windows: windows.length };
  }, { appUrl: device.page.url(), page: pageUrl }, { label: 'where is the web view' });
}

// The agent tools website_read_content and website_screenshot call the same web manager methods as
// these app calls. External agents are refused while no vault is open, and today closing the window
// locks every vault, so with the window closed the app's calls stand in for the agent's.

/** The page's counter, read through the session's read-content call. */
export async function readCounter(device, sessionId) {
  const text = await invoke(device, 'web_session_read_content', { sessionId, selector: '#n', format: 'text' });
  return Number(text);
}

/** One screenshot of the session through its screenshot call. */
export async function sessionScreenshot(device, sessionId) {
  try {
    const image = await invoke(device, 'web_session_screenshot', { sessionId }, { timeoutMs: 15_000 });
    return { ok: typeof image === 'string' && image.length > 0, image, text: '' };
  } catch (err) {
    return { ok: false, image: '', text: String(err).slice(0, 200) };
  }
}

/** Saves a session screenshot (base64 PNG, what the agent's tool returns) next to the run's shots. */
export function saveSessionShot(ctx, image, label) {
  const file = path.join(ctx.run.runDir, 'shots', `${label}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(image, 'base64'));
  ctx.step(`session screenshot ${file.slice(ctx.run.runDir.length + 1)}`);
}

/**
 * Memory (MB) and CPU (% over `sampleMs`) of the host window's own page process and of each web
 * session's page process.
 */
export function hostCost(device, sampleMs = 3_000) {
  return mainEval(device, async ({ app, BrowserWindow, webContents }, { appUrl, wait }) => {
    // CPU use is measured between two reads; the first read only starts the count.
    app.getAppMetrics();
    await new Promise((r) => setTimeout(r, wait));
    const metrics = app.getAppMetrics();
    const of = (pid) => metrics.find((m) => m.pid === pid);
    const appOrigin = new URL(appUrl).origin;
    const host = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.isVisible() && w.webContents.getURL() === 'about:blank');
    const hostMetric = host ? of(host.webContents.getOSProcessId()) : null;
    const pages = webContents.getAllWebContents().filter((wc) => /^https?:/.test(wc.getURL()) && !wc.getURL().startsWith(appOrigin))
      .map((wc) => ({ url: wc.getURL(), m: of(wc.getOSProcessId()) }));
    const mb = (m) => (m ? Math.round(m.memory.workingSetSize / 1024) : null);
    const cpu = (m) => (m ? Math.round(m.cpu.percentCPUUsage * 10) / 10 : null);
    return {
      host: hostMetric ? { mb: mb(hostMetric), cpu: cpu(hostMetric) } : null,
      pages: pages.map((p) => ({ url: p.url, mb: mb(p.m), cpu: cpu(p.m) })),
    };
  }, { appUrl: device.page.url(), wait: sampleMs }, { label: 'host cost' });
}
