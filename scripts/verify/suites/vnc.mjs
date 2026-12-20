// VNC sessions held by the main process, against a real Linux VNC server (TigerVNC in an OrbStack
// container). Opt-in: it builds a small container image, so it is run by name, never in `all`.

import fs from 'node:fs';
import path from 'node:path';
import { startTigerVnc, VNC_SIZE } from '../lib/vnc-server.mjs';
import { closeToTray, trayState } from '../lib/trust-flows.mjs';
import { openEntry, withStores } from '../lib/restyle-data.mjs';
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
  ctx.check(wrong.isError && wrong.text.includes('The VNC server did not accept the login. Check the username and password.'), `a wrong password is refused in plain words: ${wrong.text.slice(0, 200)}`);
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
  ],
};
