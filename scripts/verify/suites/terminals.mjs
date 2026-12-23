// Many terminal tabs: the browser's WebGL context limit, idle cost, and sizes of tabs in the back.

import net from 'node:net';
import path from 'node:path';
import { startRecordingSsh } from '../lib/recording-ssh.mjs';
import { openEntry, withStores } from '../lib/restyle-data.mjs';
import { addSecretProbe, callSecretProbe, removeSecretProbe, SECRET_PROBE_CHANNEL, secretCalls, secretHits, watchForSecrets } from '../lib/secret-watch.mjs';
import { secretsWriteOnly } from '../lib/secrets-write-only-scenario.mjs';

const PASSWORD = 'verify-terminals-pw-1';
const TABS = 25;
// Idle layout and style work with 25 tabs; it was about 125 ms a second while contexts churned.
const MAX_IDLE_LAYOUT_MS_PER_S = 20;
const TOO_MANY_CONTEXTS = /Too many active WebGL contexts/;

async function idleCost(ui, cdp, ms) {
  const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const a = await read();
  await ui.sleep(ms);
  const b = await read();
  const secs = b.Timestamp - a.Timestamp;
  const perSec = (key) => ((b[key] - a[key]) * 1000) / secs;
  return { taskMs: perSec('TaskDuration'), layoutMs: perSec('LayoutDuration') + perSec('RecalcStyleDuration') };
}

function bringToFront(device, sessionId) {
  return device.page.evaluate(async (id) => {
    const { useLayoutStore, getAllLeaves } = await import('/src/stores/layoutStore.ts');
    const layout = useLayoutStore.getState();
    const leaf = getAllLeaves(layout.root).find((l) => l.sessionIds.includes(id));
    layout.setActiveSessionInPane(leaf.id, id);
  }, sessionId);
}

/** The tab's terminal draws with a live WebGL context and its screen holds the shell's prompt. */
function drawnInFront(device, sessionId) {
  return device.page.evaluate(async (id) => {
    const { terminalScreenLines } = await import('/src/components/sessions/TerminalView.tsx');
    const host = [...document.querySelectorAll('[data-cv-driven-session]')].find((el) => el.getAttribute('data-cv-driven-session') === id);
    const xterm = host?.querySelector('.xterm');
    if (!xterm || xterm.getClientRects().length === 0) return false;
    const contexts = [...xterm.querySelectorAll('canvas')].map((c) => c.getContext('webgl2')).filter(Boolean);
    const text = (terminalScreenLines(id, 50) ?? []).join('').trim();
    return contexts.length === 1 && !contexts[0].isContextLost() && text.length > 0;
  }, sessionId);
}

async function shellSize(agent, sessionId) {
  const res = await agent.callToolRaw('terminal_execute', { connection_id: sessionId, command: 'echo "SIZE $(tput cols)x$(tput lines)"' });
  return (res.text.match(/SIZE \d+x\d+/g) ?? []).at(-1);
}

async function manyTabs(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('tm1');
  const consoleLines = [];
  device.page.on('console', (m) => consoleLines.push(m.text()));
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'Terminals.conduit'), PASSWORD);

  const shells = await device.page.evaluate(async (count) => {
    const { useSessionStore } = await import('/src/stores/sessionStore.ts');
    const ids = [];
    for (let i = 0; i < count; i++) {
      ids.push(await useSessionStore.getState().createLocalShell());
      await new Promise((r) => setTimeout(r, 200));
    }
    return ids;
  }, TABS);
  ctx.checkEqual(shells.length, TABS, `${TABS} local shell tabs open`);
  // A lost WebGL context is reported 3 s after the browser takes it.
  await ui.sleep(4000);
  ctx.step(`opened ${TABS} local shell tabs`);

  const cdp = await device.page.context().newCDPSession(device.page);
  await cdp.send('Performance.enable');
  const idle = await idleCost(ui, cdp, 5000);
  ctx.step(`idle with ${TABS} tabs: ${idle.taskMs.toFixed(1)} ms of work and ${idle.layoutMs.toFixed(1)} ms of layout a second`);
  ctx.check(idle.layoutMs < MAX_IDLE_LAYOUT_MS_PER_S, `idle layout stays under ${MAX_IDLE_LAYOUT_MS_PER_S} ms a second: ${idle.layoutMs.toFixed(1)}`);
  await ctx.shot(device, 'twenty-five-tabs');

  for (const id of shells) {
    await bringToFront(device, id);
    await ctx.waitFor(() => drawnInFront(device, id), { timeoutMs: 5000, intervalMs: 100, label: `tab ${id.slice(0, 8)} draws in front` });
  }
  ctx.step(`each of the ${TABS} tabs draws with WebGL when brought to the front`);
  const lost = consoleLines.filter((l) => TOO_MANY_CONTEXTS.test(l));
  ctx.checkEqual(lost, [], 'the browser never takes a WebGL context away');

  const agent = await ctx.connectMcp(device);
  const { session_id: agentShell } = await agent.callTool('local_shell_create', {});
  await ctx.waitFor(() => device.page.$(`[data-tabbar] [data-cv-tab="${agentShell}"]`), { timeoutMs: 10_000, intervalMs: 200, label: "a tab for the agent's shell" });
  await bringToFront(device, agentShell);
  await ctx.waitFor(() => drawnInFront(device, agentShell), { timeoutMs: 10_000, intervalMs: 200, label: "the agent's shell draws in front" });
  const inFront = await shellSize(agent, agentShell);
  await bringToFront(device, shells[0]);
  await ui.sleep(1000);
  const inBack = await shellSize(agent, agentShell);
  ctx.checkEqual(inBack, inFront, "the agent's shell keeps its size while its tab is in the back");
  ctx.step(`the agent's shell is ${inFront} in front and ${inBack} in the back`);
  await agent.close();
}

const SSH_PW = 'verify-ssh-entry-pw-7Kq';
const PICKED_PW = 'verify-picked-login-pw-3Zx';
const OTHER_PW = 'verify-ssh-other-pw-9Wd';
const RDP_PW = 'verify-rdp-entry-pw-5Mv';

/** A TCP port that takes a connection and drops it at once, so an RDP open fails fast after its login is read. */
async function droppingPort(ctx) {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ctx.run.onCleanup('stop the RDP stand-in port', () => new Promise((resolve) => server.close(() => resolve())));
  return server.address().port;
}

function sessionOf(device, entryId) {
  return withStores(device, (id, s) => {
    const found = s.session.getState().sessions.find((x) => x.entryId === id);
    return found ? { id: found.id, type: found.type, status: found.status, error: found.error ?? null } : null;
  }, entryId);
}

function connected(ctx, device, entryId, label) {
  return ctx.waitFor(async () => {
    const s = await sessionOf(device, entryId);
    return s?.status === 'connected' ? s : null;
  }, { timeoutMs: 20_000, intervalMs: 250, label });
}

/** SSH and RDP entries open, type and are read from the vault in the main process; the window never receives their passwords. */
async function loginsStayInMain(ctx) {
  const { flows, ui } = ctx;
  const ssh = await startRecordingSsh({ passwordOnly: true });
  ctx.run.onCleanup('stop the recording SSH server', () => ssh.close());
  const rdpPort = await droppingPort(ctx);
  const device = await ctx.launchDevice('lg');
  ssh.trustOn(device);
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'Logins.conduit'), PASSWORD);

  const own = await flows.addEntry(device, { name: 'own-login', host: '127.0.0.1', port: ssh.port, username: 'verify', password: SSH_PW });
  const picked = await flows.addEntry(device, { name: 'picked login', entry_type: 'credential', host: null, port: null, username: 'picked', password: PICKED_PW });
  const other = await flows.addEntry(device, { name: 'other-login', host: '127.0.0.1', port: ssh.port, username: 'other', password: OTHER_PW });
  const rdp = await flows.addEntry(device, { name: 'rdp-login', entry_type: 'rdp', host: '127.0.0.1', port: rdpPort, username: 'verify', password: RDP_PW });
  ctx.step(`two SSH entries, a stored login and an RDP entry, each with its own password; SSH on ${ssh.port}, RDP stand-in on ${rdpPort}`);

  await addSecretProbe(ui, device, SSH_PW);
  ctx.run.onCleanup('remove the secret probe', () => removeSecretProbe(ui, device).catch(() => undefined));
  const watching = await watchForSecrets(ui, device, [SSH_PW, PICKED_PW, OTHER_PW, RDP_PW]);
  ctx.check(watching.ok, 'the main process IPC can be watched');
  ctx.step(`watching ${watching.channels} IPC channels: every call from the window, every answer and every message to it`);

  await openEntry(device, own.id);
  const ownTab = await connected(ctx, device, own.id, 'the SSH entry connects');
  ctx.checkEqual(ssh.logins().map((l) => [l.username, l.password === SSH_PW]), [['verify', true]], "the server got the entry's own login, read from the vault");
  ctx.step('an SSH entry opened from ids signed in with its own password');

  await withStores(device, (ids, s) => void s.entry.getState().openEntryWithCredential(ids[0], ids[1]), [other.id, picked.id]);
  await connected(ctx, device, other.id, 'the SSH entry opened with the stored login connects');
  const last = ssh.logins().at(-1);
  ctx.check(last?.username === 'picked' && last?.password === PICKED_PW, 'the server got the stored login the user picked, read from the vault');
  ctx.step('an SSH entry opened with a stored login signed in with that login');

  await ui.invoke(device, 'entry_type_login', { id: own.id, fields: 'password', sessionId: ownTab.id, sessionType: 'ssh' });
  await ctx.waitFor(() => ssh.received().includes(SSH_PW), { timeoutMs: 10_000, label: 'the typed password reaches the server' });
  ctx.step("typing the entry's password into its tab reached the server from the main process");

  const shown = await ui.invoke(device, 'entry_resolve_credential', { id: own.id });
  ctx.check(shown?.username === 'verify' && !('password' in shown) && shown?.has_password === true, `the window sees who signs in and that there is a password: ${JSON.stringify(shown)}`);

  await openEntry(device, rdp.id);
  const rdpEnd = await ctx.waitFor(async () => {
    const s = await sessionOf(device, rdp.id);
    return s && s.status !== 'connecting' ? s : null;
  }, { timeoutMs: 45_000, intervalMs: 500, label: 'the RDP open ends at the stand-in port' });
  ctx.step(`the RDP entry opened from ids; the stand-in dropped it (${rdpEnd.status}: ${rdpEnd.error ?? 'no error'})`);

  const calls = await secretCalls(ui, device);
  for (const channel of ['ssh_session_create', 'rdp_connect', 'entry_type_login', 'entry_resolve_credential']) {
    ctx.check(calls.includes(channel), `the watch saw ${channel}`);
  }
  ctx.checkEqual(await secretHits(ui, device), [], 'no call from the window, no answer to it and no message to it held an SSH or RDP password');
  await ctx.shot(device, 'ssh-rdp-logins');

  // The watch itself: an answer that does hold a password is seen.
  await callSecretProbe(ui, device);
  ctx.checkEqual(await secretHits(ui, device), [`answer to ${SECRET_PROBE_CHANNEL} (secret 1)`], 'the watch sees a password in an answer that holds it');
  ctx.step('the window never received an SSH or RDP password while opening, typing or reading who signs in');
}

export default {
  id: 'terminals',
  title: 'Terminal tabs',
  scenarios: [
    {
      id: 'many-tabs',
      title: `${TABS} terminal tabs: each draws when brought to the front, idle stays cheap, and a shell in a tab in the back keeps its size`,
      needsBackend: false,
      run: manyTabs,
    },
    {
      id: 'logins-stay-in-main',
      title: 'SSH and RDP entries open from ids: the main process reads each login from the vault, signs in, types it, and the window never receives an SSH or RDP password',
      needsBackend: false,
      run: loginsStayInMain,
    },
    {
      id: 'secrets-write-only',
      title: 'Saved secrets are write-only in the window: the entry page, the editor, password history, the one-time password and secret chips work while no answer or message to the window holds a saved secret',
      needsBackend: false,
      run: secretsWriteOnly,
    },
  ],
};
