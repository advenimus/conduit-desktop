// Review data: a personal vault with folders, nested folders, long names and every entry type.
import { invoke, sleep } from '../lib/ui.mjs';
import { refreshEntries } from '../lib/flows.mjs';
import { withStores } from '../lib/restyle-data.mjs';

export const PASSWORD = 'ux-review-pw-1';
const RUNBOOK = '# Failover runbook\n\nAfter a datacenter failover:\n\n- Check backups\n- Rotate keys\n- Confirm DNS\n';

async function create(d, fields) {
  const e = await invoke(d, 'entry_create', fields);
  await sleep(25);
  return e;
}

/** Fills the open vault. Returns ids by key. */
export async function fillReview(d, { siteUrl }) {
  const folder = (name, parent) => invoke(d, 'folder_create', { name, ...(parent ? { parent_id: parent } : {}) });
  const prod = await folder('Production');
  const staging = await folder('Staging');
  const customers = await folder('Customers and Managed Service Clients');
  const contoso = await folder('Contoso Pharmaceuticals International', customers.id);
  await folder('Empty folder');
  const admin = await create(d, { name: 'Domain Admin', entry_type: 'credential', username: 'admin', password: 'Reference-Only-1', credential_type: 'password' });
  const longLogin = await create(d, { name: 'Contoso Pharmaceuticals International Domain Administrator Break-Glass Account', entry_type: 'credential', username: 'contoso\\breakglass.administrator', password: 'Reference-Only-2', credential_type: 'password', folder_id: contoso.id });
  const db = await create(d, { name: 'db-01', entry_type: 'ssh', folder_id: prod.id, host: '10.0.10.4', port: 22, username: 'postgres' });
  const dc = await create(d, { name: 'DC-01', entry_type: 'rdp', folder_id: prod.id, host: '10.0.10.5', port: 3389, credential_id: admin.id });
  const mac = await create(d, { name: 'Build Mac', entry_type: 'vnc', folder_id: staging.id, host: '10.0.20.7', port: 5900 });
  const runbook = await create(d, { name: 'Runbook', entry_type: 'document', config: { content: RUNBOOK } });
  const web = await create(d, { name: 'web-01', entry_type: 'ssh', folder_id: prod.id, host: '127.0.0.1', port: 1, username: 'deploy' });
  const site = await create(d, { name: 'Intranet Status', entry_type: 'web', folder_id: staging.id, host: siteUrl });
  const longName = await create(d, { name: 'contoso-pharma-intl-prod-sql-cluster-node-03.corp.contoso-pharmaceuticals.example', entry_type: 'ssh', folder_id: contoso.id, host: 'sql03.corp.contoso-pharmaceuticals.example', port: 22, username: 'svc_backup' });
  await invoke(d, 'entry_update', { id: web.id, is_favorite: true });
  await sleep(25);
  await invoke(d, 'entry_update', { id: site.id, is_favorite: true });
  await refreshEntries(d);
  await withStores(d, async (_, st) => {
    await st.vault.getState().loadCredentials();
    return true;
  }, null, { label: 'reload credentials' });
  return { prod: prod.id, staging: staging.id, customers: customers.id, contoso: contoso.id, admin: admin.id, longLogin: longLogin.id, db: db.id, dc: dc.id, mac: mac.id, runbook: runbook.id, web: web.id, site: site.id, longName: longName.id };
}
