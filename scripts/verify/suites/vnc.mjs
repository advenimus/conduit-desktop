// VNC sessions held by the main process, against a real Linux VNC server (TigerVNC in an OrbStack
// container). Opt-in: it builds a small container image, so it is run by name, never in `all`.

import fs from 'node:fs';
import path from 'node:path';
import { startTigerVnc, VNC_SIZE } from '../lib/vnc-server.mjs';
import { closeToTray, reopenFromTray, trayState } from '../lib/trust-flows.mjs';
import { openEntry, openTerminal, withStores } from '../lib/restyle-data.mjs';
import { runCommand } from '../lib/proc.mjs';
import { addSecretProbe, callSecretProbe, removeSecretProbe, SECRET_PROBE_CHANNEL, secretHits, watchForSecrets } from '../lib/secret-watch.mjs';

const VAULT_PASSWORD = 'verify-vnc-password-1';
const VNC_PASSWORD = 'verify-vnc-pw';
const SHIFT_L = 0xffe1;

/** A device with a vault open, an MCP client, and the TigerVNC server. */
async function setup(ctx, deviceName) {
  const { flows } = ctx;
  const server = await startTigerVnc(ctx, { password: VNC_PASSWORD });
  ctx.step(`TigerVNC with its default login types listens on ${server.host}:${server.port}`);
  const device = await ctx.launchDevice(deviceName);
  await flows.enterLocalMode(device);
  const vaultFile = path.join(ctx.cloudDir, `Vnc-${deviceName}.conduit`);
  await flows.createVault(device, vaultFile, VAULT_PASSWORD);
  const mcp = await ctx.connectMcp(device);
  const open = (password) => mcp.callToolRaw('connection_open', { connection_type: 'vnc', host: server.host, port: server.port, password });
  const mainLog = () => fs.readFileSync(device.mainLog, 'utf8');
  return { server, device, mcp, open, mainLog, vaultFile };
}

async function mainProcessLogin(ctx) {
  const { ui } = ctx;
  const { server, device, mcp, open, mainLog } = await setup(ctx, 'v');
  const openIds = async () => (await ui.invoke(device, 'open_sessions_list')).map((s) => s.sessionId);

  const wrong = await open('not-the-password');
  ctx.check(wrong.isError && wrong.text.includes('The VNC server did not accept the login. Check the password.'), `a wrong password is refused in plain words: ${wrong.text.slice(0, 200)}`);
  ctx.checkEqual(await openIds(), [], 'a failed login opens no session');
  ctx.step('a wrong password was refused when the session opened, in plain words');

  const opened = await open(VNC_PASSWORD);
  ctx.check(!opened.isError, `the agent opened the VNC session: ${opened.text.slice(0, 200)}`);
  const id = opened.data.id;
  const dims = await mcp.callTool('vnc_get_dimensions', { connection_id: id });
  ctx.checkEqual([dims.width, dims.height], [VNC_SIZE.width, VNC_SIZE.height], 'the session opened logged in, with the server\'s screen size');
  ctx.check(mainLog().includes(`[VNC] Session ${id} connected: ${VNC_SIZE.width}x${VNC_SIZE.height}`), 'the main process logged in');
  ctx.check((await openIds()).includes(id), 'the session is in the Open sessions list');
  ctx.step('the main process logged in to TigerVNC (VNC password chosen over anonymous TLS)');

  const shot = await mcp.callToolRaw('vnc_screenshot', { connection_id: id });
  ctx.check(!shot.isError && (shot.result.content ?? []).some((c) => c.type === 'image'), `a screenshot comes from the main process: ${shot.text.slice(0, 200)}`);
  const asked = await ui.invokeResult(device, 'vnc_get_ws_info', { sessionId: id });
  ctx.check(!asked.ok, 'the window has no channel that hands it the login');
  await ctx.shot(device, 'vnc-tab');
  ctx.step('a screenshot came from the main process; the window has no channel that hands it the login');

  await server.stop();
  await ctx.waitFor(async () => !(await openIds()).includes(id), { timeoutMs: 15_000, intervalMs: 250, label: 'the session leaves the Open sessions list' });
  ctx.check(mainLog().includes(`[VNC] Session ${id} disconnected: The VNC server closed the connection.`), 'the main process saw the server go away');
  ctx.step('the server went away: the main process ended the session and it left the list');
}

/** The user's own VNC tab: drawn from the main process, typed and clicked into, never given the password. */
async function userView(ctx) {
  const { ui, flows } = ctx;
  const server = await startTigerVnc(ctx, { password: VNC_PASSWORD });
  ctx.step(`TigerVNC listens on ${server.host}:${server.port}`);
  const device = await ctx.launchDevice('u');
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'Vnc-u.conduit'), VAULT_PASSWORD);
  const entry = await flows.addEntry(device, { name: 'Test desktop', entry_type: 'vnc', host: server.host, port: server.port, password: VNC_PASSWORD });
  ctx.step('a VNC entry with its own password is in the vault');

  await addSecretProbe(ui, device, VNC_PASSWORD);
  ctx.run.onCleanup('remove the secret probe', () => removeSecretProbe(ui, device).catch(() => undefined));
  const watching = await watchForSecrets(ui, device, [VNC_PASSWORD]);
  ctx.check(watching.ok, 'the main process IPC can be watched for the password');
  ctx.step(`watching ${watching.channels} IPC channels and every message to the window for the password`);

  const id = await openEntry(device, entry.id);
  await ctx.waitFor(() => withStores(device, (sid, s) => s.session.getState().sessions.find((x) => x.id === sid)?.status === 'connected', id), {
    timeoutMs: 20_000, label: 'the VNC tab connects',
  });

  const canvas = `canvas[data-cv-session-screen="${id}"]`;
  const drawn = await ctx.waitFor(() => device.page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el || el.width === 0) return null;
    const ctx2d = el.getContext('2d');
    const alpha = ctx2d.getImageData(el.width / 2, el.height / 2, 1, 1).data[3];
    return alpha === 255 ? { width: el.width, height: el.height } : null;
  }, canvas), { timeoutMs: 15_000, intervalMs: 250, label: 'the tab draws the remote screen' });
  ctx.checkEqual([drawn.width, drawn.height], [VNC_SIZE.width, VNC_SIZE.height], 'the tab draws the remote screen at its size, from frames the main process sends');
  ctx.step('the tab drew the remote screen from the main process');

  const before = await server.input();
  const box = await device.page.locator(canvas).boundingBox();
  const scale = box.width / VNC_SIZE.width;
  await device.page.mouse.click(box.x + 120 * scale, box.y + 80 * scale);
  await device.page.keyboard.type('hi1');
  await device.page.keyboard.press('Enter');
  const got = await ctx.waitFor(async () => {
    const now = await server.input();
    const keys = now.keys.slice(before.keys.length);
    const buttons = now.buttons.slice(before.buttons.length);
    return keys.length >= 4 && buttons.length >= 1 ? { keys, buttons } : null;
  }, { timeoutMs: 10_000, intervalMs: 250, label: 'the desktop receives the user\'s keys and click' });
  ctx.checkEqual(got.keys, [0x68, 0x69, 0x31, 0xff0d], 'the desktop received the user\'s "hi1" and Enter');
  ctx.checkEqual(got.buttons.length, 1, 'the desktop received one click');
  const [click] = got.buttons;
  ctx.check(click.button === 1 && Math.abs(click.x - 120) <= 1 && Math.abs(click.y - 80) <= 1, `the click landed where the user clicked: ${JSON.stringify(click)}`);
  await ctx.shot(device, 'vnc-user-tab');
  ctx.step('the user\'s typed keys and click reached the desktop on the main-process connection');

  ctx.checkEqual(await secretHits(ui, device), [], 'no call from the window, no answer to it and no message to it held the VNC password');
  ctx.step('the window never received the VNC password');

  // The watch itself: an answer that does hold the password is seen.
  await callSecretProbe(ui, device);
  ctx.checkEqual(await secretHits(ui, device), [`answer to ${SECRET_PROBE_CHANNEL} (secret 1)`], 'the watch sees the password in an answer that holds it');
}

async function agentToolsNoWindow(ctx) {
  const { ui } = ctx;
  const { server, device, mcp, open } = await setup(ctx, 'w');
  const opened = await open(VNC_PASSWORD);
  ctx.check(!opened.isError, `the agent opened the VNC session: ${opened.text.slice(0, 200)}`);
  const id = opened.data.id;

  // Destroying skips the close handler, so this untrusted vault stays open: closing the window
  // locks every vault that is not trusted, and external agents need an open vault.
  const left = await ui.mainEval(device, ({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
    return BrowserWindow.getAllWindows().length;
  }, null, { label: 'destroy every window' });
  ctx.checkEqual(left, 0, 'the app runs with no window at all, so no VNC tab or viewer');
  ctx.step('every window was destroyed with the vault still open');

  const before = await server.input();
  const started = Date.now();
  const typed = await mcp.callToolRaw('vnc_type', { connection_id: id, text: 'Hi1' });
  ctx.check(!typed.isError, `vnc_type works with no window: ${typed.text.slice(0, 200)}`);
  const full = await mcp.callToolRaw('vnc_screenshot', { connection_id: id, format: 'png', max_width: 0 });
  ctx.check(!full.isError && (full.result.content ?? []).some((c) => c.type === 'image'), `vnc_screenshot works with no window: ${full.text.slice(0, 200)}`);
  const clicked = await mcp.callToolRaw('vnc_click', { connection_id: id, x: 120, y: 80 });
  ctx.check(!clicked.isError, `vnc_click works with no window: ${clicked.text.slice(0, 200)}`);
  const pressed = await mcp.callToolRaw('vnc_send_key', { connection_id: id, key: 'Enter' });
  ctx.check(!pressed.isError, `vnc_send_key works with no window: ${pressed.text.slice(0, 200)}`);
  const elapsed = Date.now() - started;
  ctx.check(elapsed < 5_000, `the tools answered at once, with no wait on a view (${elapsed} ms)`);

  const got = await ctx.waitFor(async () => {
    const now = await server.input();
    const keys = now.keys.slice(before.keys.length);
    const buttons = now.buttons.slice(before.buttons.length);
    return keys.length >= 5 && buttons.length >= 1 ? { keys, buttons } : null;
  }, { timeoutMs: 10_000, intervalMs: 250, label: 'the desktop receives the keys and the click' });
  ctx.checkEqual(got.keys, [SHIFT_L, 0x48, 0x69, 0x31, 0xff0d], 'the desktop received "Hi1" (Shift held for the capital) and Enter');
  ctx.checkEqual(got.buttons, [{ button: 1, x: 120, y: 80 }], 'the desktop received a left click where the agent clicked');

  const image = (full.result.content ?? []).find((c) => c.type === 'image');
  const png = Buffer.from(image.data, 'base64');
  ctx.checkEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [VNC_SIZE.width, VNC_SIZE.height], 'the screenshot is a full-size PNG of the remote screen');
  ctx.step('with no window, an agent typed, pressed a key, clicked and took a screenshot on the main-process connection');

  await server.stop();
  await ctx.waitFor(async () => {
    const list = await mcp.callTool('connection_list', {});
    return !(list.connections ?? []).some((c) => c.id === id);
  }, { timeoutMs: 15_000, intervalMs: 250, label: 'the session leaves connection_list' });
  ctx.step('the server went away: the session ended with no window');
}

async function agentToolsWindowClosedToTray(ctx) {
  const { ui } = ctx;
  const { server, device, mcp, open, vaultFile } = await setup(ctx, 'x');
  const [{ id: vaultId }] = (await ui.invoke(device, 'open_vaults_list')).vaults;
  await ui.invoke(device, 'vault_trust_grant', { vaultId, password: VAULT_PASSWORD });
  ctx.checkEqual((await ui.invoke(device, 'vault_trust_list')).map((r) => r.vaultId), [vaultId], 'the vault is trusted');
  const opened = await open(VNC_PASSWORD);
  ctx.check(!opened.isError, `the agent opened the VNC session: ${opened.text.slice(0, 200)}`);
  const id = opened.data.id;
  ctx.step('a trusted vault is open and an agent opened a VNC session');

  await closeToTray(device);
  ctx.checkEqual((await trayState(device)).visible, false, 'the window closed to the tray');
  ctx.checkEqual(await ui.invoke(device, 'vault_is_unlocked', { filePath: vaultFile }), true, 'the trusted vault stays open with the window closed');
  const listed = await mcp.callTool('connection_list', {});
  ctx.check((listed.connections ?? []).some((c) => c.id === id), 'the VNC session is still open with the window closed');
  ctx.step('closed to the tray: the trusted vault and its VNC session stayed open');

  const before = await server.input();
  const typed = await mcp.callToolRaw('vnc_type', { connection_id: id, text: 'Ok2' });
  ctx.check(!typed.isError, `vnc_type works with the window closed: ${typed.text.slice(0, 200)}`);
  const clicked = await mcp.callToolRaw('vnc_click', { connection_id: id, x: 64, y: 48 });
  ctx.check(!clicked.isError, `vnc_click works with the window closed: ${clicked.text.slice(0, 200)}`);
  const shot = await mcp.callToolRaw('vnc_screenshot', { connection_id: id, format: 'png', max_width: 0 });
  const image = (shot.result?.content ?? []).find((c) => c.type === 'image');
  ctx.check(!shot.isError && !!image, `vnc_screenshot works with the window closed: ${shot.text.slice(0, 200)}`);
  const png = Buffer.from(image.data, 'base64');
  ctx.checkEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [VNC_SIZE.width, VNC_SIZE.height], 'the screenshot is a full-size PNG of the remote screen');
  const got = await ctx.waitFor(async () => {
    const now = await server.input();
    const keys = now.keys.slice(before.keys.length);
    const buttons = now.buttons.slice(before.buttons.length);
    return keys.length >= 4 && buttons.length >= 1 ? { keys, buttons } : null;
  }, { timeoutMs: 10_000, intervalMs: 250, label: 'the desktop receives the keys and the click' });
  ctx.checkEqual(got.keys, [SHIFT_L, 0x4f, 0x6b, 0x32], 'the desktop received "Ok2" (Shift held for the capital)');
  ctx.checkEqual(got.buttons, [{ button: 1, x: 64, y: 48 }], 'the desktop received a left click where the agent clicked');
  ctx.step('with the window closed to the tray, an agent typed, clicked and took a screenshot in the trusted vault\'s VNC session');
}

/** The app allows an agent 30 screenshots a minute. */
const SCREENSHOT_EVERY_MS = 2_100;

/** Opens a white window over the whole remote screen, for `seconds` or until the server goes away. */
const cover = (seconds) => `DISPLAY=:0 ${seconds ? `timeout ${seconds} ` : ''}xev -geometry ${VNC_SIZE.width}x${VNC_SIZE.height}+0+0 > /dev/null 2>&1`;

/** Runs `script` on the remote desktop's own computer and returns once it has ended. */
function runOnDesktop(ctx, server, script, how = []) {
  return runCommand('docker', ['--context', 'orbstack', 'exec', ...how, server.name, 'sh', '-c', script], { label: 'docker exec', logFile: ctx.run.logPath('vnc-server.log') });
}

/** The same, but returns at once. */
const startOnDesktop = (ctx, server, script) => runOnDesktop(ctx, server, script, ['-d']);

/** Covers and uncovers the remote screen `times` times, about 3 changes a second; returns once it is uncovered for good. */
const blink = (ctx, server, times) => runOnDesktop(ctx, server, `for i in $(seq ${times}); do ${cover(0.3)}; sleep 0.3; done`);

/** The middle pixel of an agent's screenshot, as r,g,b. */
async function screenshotPixel(ctx, device, mcp, id) {
  const shot = await mcp.callToolRaw('vnc_screenshot', { connection_id: id, format: 'png', max_width: 0 });
  const image = (shot.result?.content ?? []).find((c) => c.type === 'image');
  ctx.check(!shot.isError && !!image, `vnc_screenshot works while nobody sees the tab: ${shot.text.slice(0, 200)}`);
  return device.page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const ctx2d = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    ctx2d.drawImage(bitmap, 0, 0);
    return ctx2d.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data.slice(0, 3).join(',');
  }, image.data);
}

/** The middle pixel the session's tab shows, as r,g,b; null until it has drawn. */
function tabPixel(device, id) {
  return device.page.evaluate((sid) => {
    const el = document.querySelector(`canvas[data-cv-session-screen="${sid}"]`);
    if (!el || el.width === 0 || el.getClientRects().length === 0) return null;
    const [r, g, b, alpha] = el.getContext('2d').getImageData(el.width / 2, el.height / 2, 1, 1).data;
    return alpha === 255 ? `${r},${g},${b}` : null;
  }, id);
}

/** Counts the pictures of session `id` sent to the window from now on, and notes when the window calls its tab hidden. */
async function watchPictures(ui, device, id) {
  await ui.mainEval(device, ({ BrowserWindow, ipcMain }, sid) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    const send = webContents.send.bind(webContents);
    globalThis.__cvPictures = 0;
    webContents.send = (channel, ...args) => {
      if (channel === 'vnc:frame' && args[0]?.sessionId === sid) globalThis.__cvPictures += 1;
      return send(channel, ...args);
    };
    globalThis.__cvTabHidden = false;
    const handlers = ipcMain._invokeHandlers;
    const setOnScreen = handlers.get('vnc_set_on_screen');
    handlers.set('vnc_set_on_screen', async (event, args) => {
      const answer = await setOnScreen(event, args);
      if (args.sessionId === sid) globalThis.__cvTabHidden = !args.onScreen;
      return answer;
    });
  }, id, { label: 'watch pictures' });
  return {
    tabHidden: () => ui.mainEval(device, () => globalThis.__cvTabHidden),
    sent: () => ui.mainEval(device, () => globalThis.__cvPictures),
    restart: () => ui.mainEval(device, () => { globalThis.__cvPictures = 0; }),
  };
}

function bringToFront(device, sessionId) {
  return withStores(device, async (sid, s) => {
    const { getAllLeaves } = await import('/src/stores/layoutStore.ts');
    const layout = s.layout.getState();
    layout.setActiveSessionInPane(getAllLeaves(layout.root).find((l) => l.sessionIds.includes(sid)).id, sid);
  }, sessionId, { label: 'bring a tab to the front' });
}

/** A device whose front tab shows an agent's VNC session and was sent its changing screen. */
async function sessionInFront(ctx, deviceName) {
  const { ui } = ctx;
  const made = await setup(ctx, deviceName);
  const { server, device, mcp, open } = made;
  const opened = await open(VNC_PASSWORD);
  ctx.check(!opened.isError, `the agent opened the VNC session: ${opened.text.slice(0, 200)}`);
  const id = opened.data.id;
  await ctx.waitFor(() => withStores(device, (sid, s) => s.session.getState().sessions.some((x) => x.id === sid), id), { timeoutMs: 10_000, label: 'the session has a tab' });
  await bringToFront(device, id);
  const before = await ctx.waitFor(() => tabPixel(device, id), { timeoutMs: 15_000, intervalMs: 250, label: 'the tab draws the remote screen' });

  const pictures = await watchPictures(ui, device, id);
  await blink(ctx, server, 3);
  await ctx.waitFor(async () => (await pictures.sent()) > 0, { timeoutMs: 10_000, intervalMs: 100, label: 'a tab in front follows the changing screen' });
  await ctx.waitFor(async () => (await tabPixel(device, id)) === before, { timeoutMs: 5_000, intervalMs: 100, label: 'the tab shows the uncovered screen again' });
  ctx.step('in front, the tab was sent the changing screen');

  /** Waits until an agent's screenshot shows what is wanted; returns its middle pixel. */
  const agentSees = (wanted, label) => ctx.waitFor(async () => {
    const pixel = await screenshotPixel(ctx, device, mcp, id);
    return wanted(pixel) ? pixel : null;
  }, { timeoutMs: 20_000, intervalMs: SCREENSHOT_EVERY_MS, label });
  return { ...made, id, before, pictures, agentSees };
}

/** Shows the app's own card of a VNC session in a corner of the page. */
async function showCard(device, sessionId) {
  await device.page.evaluate(async (sid) => {
    const { default: Preview } = await import('/src/components/chat/SessionPreview.tsx');
    const React = (await import('/@id/react')).default;
    const { createRoot } = (await import('/@id/react-dom/client')).default;
    const box = document.createElement('div');
    box.id = 'cv-card';
    box.style.cssText = 'position:fixed;right:10px;bottom:10px;width:320px;height:150px;z-index:9999';
    document.body.append(box);
    globalThis.__cvCard = createRoot(box);
    globalThis.__cvCard.render(React.createElement(Preview, { sessionId: sid, connectionType: 'vnc' }));
  }, sessionId);
  return {
    pixel: () => device.page.evaluate(() => {
      const el = document.querySelector('#cv-card canvas');
      return el?.width ? el.getContext('2d').getImageData(el.width / 2, el.height / 2, 1, 1).data.slice(0, 3).join(',') : null;
    }),
    remove: () => device.page.evaluate(() => {
      globalThis.__cvCard.unmount();
      document.getElementById('cv-card').remove();
    }),
  };
}

/** A tab nobody sees costs the window nothing, and is right the moment it is seen again. */
async function hiddenTab(ctx) {
  const { ui } = ctx;
  const { server, device, id, before, pictures, agentSees } = await sessionInFront(ctx, 'h');

  await openTerminal(device);
  await ctx.waitFor(async () => (await tabPixel(device, id)) === null, { timeoutMs: 10_000, label: 'the VNC tab is in the back' });
  await ctx.waitFor(pictures.tabHidden, { timeoutMs: 5_000, intervalMs: 50, label: 'the window tells the main process that the tab is hidden' });
  await pictures.restart();
  await blink(ctx, server, 5);
  await agentSees((pixel) => pixel === before, 'an agent sees the uncovered screen');
  await startOnDesktop(ctx, server, cover(6));
  await agentSees((pixel) => pixel !== before, 'an agent sees the screen covered');
  await agentSees((pixel) => pixel === before, 'an agent sees the screen uncovered again');
  ctx.checkEqual(await pictures.sent(), 0, 'the window was sent no picture while the tab was hidden');
  ctx.step('hidden behind a terminal: an agent\'s screenshots followed every change and the window was sent no picture');

  const card = await showCard(device, id);
  await ctx.waitFor(async () => (await card.pixel()) === before, { timeoutMs: 5_000, intervalMs: 100, label: 'the session card shows the remote screen' });
  await startOnDesktop(ctx, server, cover(6));
  await ctx.waitFor(async () => (await card.pixel()) !== before, { timeoutMs: 5_000, intervalMs: 100, label: 'the card shows the screen covered' });
  await ctx.waitFor(async () => (await card.pixel()) === before, { timeoutMs: 15_000, intervalMs: 100, label: 'the card shows the screen uncovered again' });
  await card.remove();
  ctx.step('a session card in view followed the screen of the hidden tab');

  // The window's calls are answered in order, so after this one the card's last call for a picture is done.
  await ui.invoke(device, 'open_sessions_list');
  await pictures.restart();
  await startOnDesktop(ctx, server, cover());
  const now = await agentSees((pixel) => pixel !== before, 'an agent sees the change that stays');
  ctx.checkEqual(await pictures.sent(), 0, 'with the card gone the window is sent no picture again');

  await bringToFront(device, id);
  await ctx.waitFor(async () => (await tabPixel(device, id)) === now, { timeoutMs: 3_000, intervalMs: 50, label: `the tab shows the change made while it was hidden (${before} to ${now})` });
  await ctx.shot(device, 'vnc-tab-shown-again');
  ctx.step(`shown again, the tab has the current picture (${before} became ${now} while it was hidden)`);
}

/** A window in the tray costs nothing either, and its front tab is right the moment it is back. */
async function hiddenWindow(ctx) {
  const { ui } = ctx;
  const { server, device, id, before, pictures, agentSees } = await sessionInFront(ctx, 'hw');
  const [{ id: vaultId }] = (await ui.invoke(device, 'open_vaults_list')).vaults;
  await ui.invoke(device, 'vault_trust_grant', { vaultId, password: VAULT_PASSWORD });

  await closeToTray(device);
  ctx.checkEqual((await trayState(device)).visible, false, 'the window closed to the tray');
  await pictures.restart();
  await blink(ctx, server, 5);
  await agentSees((pixel) => pixel === before, 'an agent sees the uncovered screen');
  await startOnDesktop(ctx, server, cover());
  const now = await agentSees((pixel) => pixel !== before, 'an agent sees the change that stays');
  ctx.checkEqual(await pictures.sent(), 0, 'the window was sent no picture while it was in the tray');
  ctx.checkEqual(await ui.invoke(device, 'vnc_card_picture', { sessionId: id }), false, 'a session card gets no picture either');
  ctx.checkEqual(await tabPixel(device, id), before, 'the tab still holds the picture from before');
  ctx.step('in the tray: an agent\'s screenshots followed every change and the window was sent no picture');

  await reopenFromTray(device);
  await ctx.waitFor(async () => (await tabPixel(device, id)) === now, { timeoutMs: 3_000, intervalMs: 50, label: `the tab shows the change made while the window was in the tray (${before} to ${now})` });
  await ctx.shot(device, 'vnc-window-shown-again');
  ctx.step(`opened again with the remote screen still, the tab has the current picture (${before} became ${now} in the tray)`);
}

export default {
  id: 'vnc',
  title: 'VNC sessions held by the main process',
  optIn: true,
  scenarios: [
    {
      id: 'main-process-login',
      title: 'TigerVNC: the main process logs in, a wrong password is refused in plain words, screenshots come from the main process, the window has no channel for the login, and the server going away ends the session',
      needsBackend: false,
      run: mainProcessLogin,
    },
    {
      id: 'user-view',
      title: 'TigerVNC: the user\'s tab draws the remote screen from the main process, the user\'s typed keys and click reach the desktop, and the window never receives the password',
      needsBackend: false,
      run: userView,
    },
    {
      id: 'agent-tools-no-window',
      title: 'TigerVNC: with every window gone, an agent types, presses keys, clicks and takes screenshots, and the desktop receives them',
      needsBackend: false,
      run: agentToolsNoWindow,
    },
    {
      id: 'agent-tools-window-closed-to-tray',
      title: 'An agent types, clicks and takes screenshots in a VNC session of a trusted vault with the window closed to the tray',
      needsBackend: false,
      run: agentToolsWindowClosedToTray,
    },
    {
      id: 'hidden-tab',
      title: 'TigerVNC: while its tab is hidden the window is sent no pictures, an agent\'s screenshots stay current and a session card in view follows the screen; shown again, the tab has the change made meanwhile',
      needsBackend: false,
      run: hiddenTab,
    },
    {
      id: 'hidden-window',
      title: 'TigerVNC: with the window in the tray it is sent no pictures and an agent\'s screenshots stay current; opened again, the front tab has the change made meanwhile',
      needsBackend: false,
      run: hiddenWindow,
    },
  ],
};
