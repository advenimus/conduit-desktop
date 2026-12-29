// Session tabs: SSH with text on it, the bars over it, connecting, an error, a web page, a dialog over it.

import { area } from '../area.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { openAcme } from '../stage.mjs';
import { closeDialog, closeTabs, dialogs, emit, openRefusedSsh, openSilentSsh, openSsh, openTab, press, see, until } from '../steps.mjs';
import { openEntry, startTestSite, withStores } from '../../restyle-data.mjs';
import { refreshEntries } from '../../flows.mjs';
import { invoke, mainEval, waitFor } from '../../ui.mjs';

/** The session as if an agent, not the person, had opened it. */
const openedByAgent = (d, sessionId, takenOver) => d.page.evaluate(async ([id, taken]) => {
  const { useOpenSessionsStore } = await import('/src/stores/openSessionsStore.ts');
  useOpenSessionsStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.sessionId === id ? { ...x, openedBy: { kind: 'external_agent', name: 'claude-code' }, takenOver: taken } : x)) }));
}, [sessionId, takenOver]);

/** A tab in a state that would need a real desktop on the other side. */
const pretendTab = (d, tab) => withStores(d, (t, s) => {
  s.session.getState().addSession(t);
  return true;
}, tab, { label: `a ${tab.type} tab` });

const askTrust = (d, question) => mainEval(d, ({ BrowserWindow }, q) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('host_trust:prompt', q);
  return true;
}, question, { label: 'ask about a host key' });

const HOST_KEY = Object.freeze({
  request_id: 'restyle-new', protocol: 'ssh', kind: 'new', hop: 'target', host: '10.0.10.12', port: 22, connection_name: 'api-01',
  fingerprint: 'SHA256:Jp0oNf3mVQk6mB0Yh7Wv1qkq3x5zTtXk1QyM8r2aL4c', description: 'ED25519', previous: null,
});

const pageOf = (d, url) => waitFor(async () => {
  const page = d.app.windows().find((p) => p.url() === url);
  return page && (await page.evaluate(() => document.readyState === 'complete')) ? page : null;
}, { timeoutMs: 15_000, intervalMs: 80, label: `${d.name}: the web page is loaded` });

export default area({
  id: 'sessions',
  title: 'Session tabs: SSH, connecting, errors, remote desktop states, a web page and a dialog over it, a command',
  device: 'rses',
  async run(s) {
    const { d } = s;
    const site = await startTestSite(s.ctx.run);
    const { ids } = await openAcme(d);
    await invoke(d, 'entry_update', { id: ids.status, host: site.url });
    // Letters a terminal draws in its first instant come out thicker now and then, and stay so; this one prints a moment later.
    const say = await invoke(d, 'entry_create', { name: 'Say hello', entry_type: 'command', config: { command: 'sleep 0.5; echo "Backups are fine"', shell: 'sh' } });
    await refreshEntries(d);
    await s.part('ssh', async () => {
      const web = await openSsh(s.ctx, d, ids.web, SHELLS.web, ADDRESS.web);
      await s.shot('ssh', { region: 'window' });
      await openedByAgent(d, web, false);
      await see(d, 'is driving web-01');
      await s.shot('ssh-agent-drives');
      await openedByAgent(d, web, true);
      await see(d, 'You have control');
      await s.shot('ssh-you-have-control');
    });
    await s.part('connecting', async () => {
      await openSilentSsh(s.ctx, d, ids.api, ADDRESS.api);
      await see(d, 'Connecting to api-01');
      await s.shot('connecting', { region: 'window' });
    });
    await s.part('error', async () => {
      await openRefusedSsh(d, ids.lb, ADDRESS.lb);
      await see(d, 'Connection error');
      await s.shot('connection-error', { region: 'window' });
    });
    await s.part('remote desktops', async () => {
      await pretendTab(d, { id: 'restyle-rdp', type: 'rdp', title: 'DC-01', status: 'connecting', entryId: ids.dc, metadata: {} });
      await s.shot('rdp-connecting');
      await pretendTab(d, { id: 'restyle-rdp-error', type: 'rdp', title: 'FS-01', status: 'disconnected', entryId: ids.fs, error: 'The login was refused', metadata: {} });
      await s.shot('rdp-error');
      await pretendTab(d, { id: 'restyle-vnc', type: 'vnc', title: 'Build Mac', status: 'connecting', entryId: ids.mac, metadata: {} });
      await s.shot('vnc-connecting');
    });
    await s.part('host key', async () => {
      await askTrust(d, HOST_KEY);
      await see(d, 'Trust this host key?');
      await s.shot('host-key-new');
      await closeDialog(d);
      await askTrust(d, { ...HOST_KEY, request_id: 'restyle-changed', kind: 'changed', previous: { fingerprint: 'SHA256:9sX2kP0dWm4uYb7QeR1cVn8tLf6hJz3aGo5iKwTqE0M', description: 'ED25519', trusted_at: '2027-11-02T09:00:00.000Z' } });
      await see(d, 'The host key changed');
      await s.shot('host-key-changed');
      await closeDialog(d);
    });
    await s.part('web', async () => {
      const web = await openEntry(d, ids.status);
      await pageOf(d, site.url);
      await until(d, async (id) => {
        const { useSessionStore } = await import('/src/stores/sessionStore.ts');
        return useSessionStore.getState().sessions.find((x) => x.id === id)?.status === 'connected';
      }, web, 'the web tab is connected');
      await s.shot('web', { region: 'window', webSession: true });
      await emit(d, 'conduit:quick-connect');
      await dialogs(d, 1);
      await s.shot('web-dialog-over', { webSession: true });
      await closeDialog(d);
      await openTab(d, web);
    });
    await s.part('command', async () => {
      await closeTabs(d);
      await openEntry(d, say.id);
      await see(d, 'Exited (0)');
      await s.shot('command');
    });
    await s.part('command-stopped', async () => {
      await closeTabs(d);
      const long = await invoke(d, 'entry_create', { name: 'Long check', entry_type: 'command', config: { command: 'sleep 0.5; echo started; sleep 60', shell: 'sh' } });
      await refreshEntries(d);
      await openEntry(d, long.id);
      await press(d, 'Stop');
      await see(d, 'Stopped');
      await s.shot('command-stopped', { added: true });
    });
  },
});
