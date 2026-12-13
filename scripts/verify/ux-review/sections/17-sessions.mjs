import { shot } from '../shotlib.mjs';
import { startRecordingSsh } from '../../lib/recording-ssh.mjs';
import { openEntry, openTerminal, withStores } from '../../lib/restyle-data.mjs';
import { invoke, sleep } from '../../lib/ui.mjs';

const state = (d) => withStores(d, (_, s) => s.session.getState().sessions.map((x) => ({ id: x.id, name: x.name ?? x.title, status: x.status, type: x.type ?? x.connectionType })), null, { label: 'sessions' });

export default async (h) => {
  const { d, ids } = h;
  const out = {};
  // A: refused connection (web-01 points at port 1)
  await openEntry(d, ids.web);
  await sleep(3500);
  await shot(h, 'session-ssh-refused');
  // B: working SSH
  h.ssh = await startRecordingSsh();
  h.run.onCleanup('stop ux ssh', () => h.ssh.close());
  h.ssh.trustOn(d);
  await invoke(d, 'entry_update', { id: ids.db, host: '127.0.0.1', port: h.ssh.port, username: 'ops', password: 'x-pass' });
  const sshId = await openEntry(d, ids.db);
  await sleep(3500);
  await shot(h, 'session-ssh-connected');
  // C: web
  await openEntry(d, ids.site);
  await sleep(3000);
  await shot(h, 'session-web');
  // D: doc + local shell
  await openEntry(d, ids.runbook);
  await openTerminal(d);
  await sleep(1200);
  await shot(h, 'session-tabs-many');
  out.sessions = await state(d);
  return out;
};
