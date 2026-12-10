import { shot } from '../shotlib.mjs';
import { invoke, sleep } from '../../lib/ui.mjs';
import { refreshEntries } from '../../lib/flows.mjs';
export default async (h) => {
  const { d } = h;
  const f = await invoke(d, 'folder_create', { name: 'Shared Network Gear' });
  await invoke(d, 'entry_create', { name: 'core-switch-01', entry_type: 'ssh', host: '10.1.0.2', port: 22, username: 'netops', folder_id: f.id });
  await invoke(d, 'entry_create', { name: 'Firewall Admin', entry_type: 'credential', username: 'admin', password: 'x-team-1', credential_type: 'password' });
  await invoke(d, 'entry_create', { name: 'Wiki', entry_type: 'web', host: 'https://wiki.example.com' });
  await refreshEntries(d);
  await sleep(1500);
  await d.page.evaluate(() => { const s = document.querySelector('[data-sidebar-panel] .overflow-x-auto'); if (s) s.scrollLeft = 0; });
  await shot(h, 'two-vaults-panel');
  return d.page.evaluate(() => document.querySelector('[data-sidebar-panel]').innerText);
};
