// VNC sessions held by the main process, against a real Linux VNC server (TigerVNC in an OrbStack
// container). Opt-in: it builds a small container image, so it is run by name, never in `all`.

import fs from 'node:fs';
import path from 'node:path';
import { startTigerVnc, VNC_SIZE } from '../lib/vnc-server.mjs';

const VAULT_PASSWORD = 'verify-vnc-password-1';
const VNC_PASSWORD = 'verify-vnc-pw';

async function mainProcessLogin(ctx) {
  const { flows, ui } = ctx;
  const server = await startTigerVnc(ctx, { password: VNC_PASSWORD });
  ctx.step(`TigerVNC with its default login types listens on ${server.host}:${server.port}`);

  const device = await ctx.launchDevice('v');
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'Vnc.conduit'), VAULT_PASSWORD);
  const mcp = await ctx.connectMcp(device);
  const open = (password) => mcp.callToolRaw('connection_open', { connection_type: 'vnc', host: server.host, port: server.port, password });
  const mainLog = () => fs.readFileSync(device.mainLog, 'utf8');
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

  // Screenshots still relay through the tab's viewer, which connects after the tab opens.
  const shot = await ctx.waitFor(async () => {
    const res = await mcp.callToolRaw('vnc_screenshot', { connection_id: id });
    return !res.isError && (res.result.content ?? []).some((c) => c.type === 'image') ? res : null;
  }, { timeoutMs: 15_000, intervalMs: 500, label: 'a screenshot from the window\'s viewer' });
  ctx.check(!!shot, 'the window\'s viewer still shows the screen');
  await ctx.shot(device, 'vnc-tab');
  ctx.step('the window\'s noVNC viewer connected beside it and gave a screenshot');

  await server.stop();
  await ctx.waitFor(async () => !(await openIds()).includes(id), { timeoutMs: 15_000, intervalMs: 250, label: 'the session leaves the Open sessions list' });
  ctx.check(mainLog().includes(`[VNC] Session ${id} disconnected: The VNC server closed the connection.`), 'the main process saw the server go away');
  ctx.step('the server went away: the main process ended the session and it left the list');
}

export default {
  id: 'vnc',
  title: 'VNC sessions held by the main process',
  optIn: true,
  scenarios: [
    {
      id: 'main-process-login',
      title: 'TigerVNC: the main process logs in, a wrong password is refused in plain words, the window still shows the screen, and the server going away ends the session',
      needsBackend: false,
      run: mainProcessLogin,
    },
  ],
};
