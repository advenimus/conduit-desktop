// The knowledge base: an asset's articles, one article, its history and review, a folder's and the vault's.

import { area } from '../area.mjs';
import { openAcme, openFolders } from '../stage.mjs';
import { HOME, closeDialog, openPage, openTab, press, see, until } from '../steps.mjs';
import { saved } from '../sync-mark.mjs';
import { invoke } from '../../ui.mjs';
import { refreshEntries } from '../../flows.mjs';

const CONTENT = '[data-content-area]';

async function seed(d, ids, folders) {
  const write = (fields) => invoke(d, 'kb_create', fields);
  await write({ scope: 'asset', entry_id: ids.web, kind: 'overview', title: 'Overview', content: '# web-01\n\nNginx in front of the shop. Ubuntu 24.04, 4 vCPU.\n\n- The app runs as **shop** under systemd\n- Certificates renew with certbot' });
  const steps = await write({ scope: 'asset', entry_id: ids.web, kind: 'procedure', title: 'Restart the web stack', summary: 'Safe restart order for nginx and the shop', content: '## Steps\n\n1. `systemctl restart shop`\n2. `systemctl restart nginx`' });
  await write({ scope: 'asset', entry_id: ids.web, kind: 'troubleshooting', title: 'Disk fills from /var/log', summary: 'The shop had no logrotate rule', content: '## Symptom\n\nDisk at 100%, nginx answers 502.' });
  await write({ scope: 'folder', folder_id: folders.Production, kind: 'facts', title: 'Production network', content: '| Item | Value |\n| --- | --- |\n| VLAN | 30 |\n| Gateway | 10.0.10.254 |' });
  await write({ scope: 'vault', kind: 'playbook', title: 'Ubuntu patching', tags: ['Ubuntu'], summary: 'The monthly patch routine', content: '## Steps\n\n1. `apt update && apt upgrade -y`\n2. Reboot in the maintenance window' });
  return steps.id;
}

const openArticle = (d, id) => d.page.evaluate(async (article) => (await import('/src/components/knowledge/kbUi.ts')).openArticle(article), id);

export default area({
  id: 'knowledge',
  title: 'Knowledge base: articles of an asset, a folder and the vault, one article, editing, history, a new article',
  device: 'rkno',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    const steps = await seed(d, ids, folders);
    const agent = await s.ctx.connectMcp(d, { clientName: 'claude-code' });
    await agent.callTool('kb_write', { article_id: steps, edits: [{ old_string: '`systemctl restart nginx`', new_string: '`systemctl reload nginx` (keeps open connections)' }], reason: 'a reload drops no connections' });
    await agent.callTool('kb_log', { entry_id: ids.web, text: 'Added a logrotate rule for /var/log/shop' });
    await refreshEntries(d);
    await openFolders(d, [folders.Production]);
    await saved(d);
    await s.part('asset', async () => {
      await openPage(d, 'openDashboardForEntry', ids.web);
      await see(d, 'Restart the web stack', { scope: CONTENT });
      await s.shot('knowledge-asset', { region: 'window' });
    });
    await s.part('article', async () => {
      await openArticle(d, steps);
      await see(d, 'Review what changed?');
      await s.shot('knowledge-article');
      await press(d, 'Review', { scope: `${CONTENT} [role=status]` });
      await see(d, 'Review changes by');
      await s.shot('knowledge-review');
      await press(d, 'Keep');
      await until(d, () => !document.body.innerText.includes('Review what changed?'), null, 'the change is kept');
      await press(d, 'History', { scope: CONTENT });
      await see(d, 'History of');
      await s.shot('knowledge-history');
      await closeDialog(d);
      await press(d, 'Edit', { scope: CONTENT });
      await until(d, () => document.querySelector('[data-content-area] textarea, [data-content-area] [contenteditable=true]') !== null, null, 'the editor');
      await s.shot('knowledge-edit');
      await press(d, 'Cancel', { scope: CONTENT });
    });
    await s.part('folder', async () => {
      await openPage(d, 'openFolderView', folders.Production);
      await see(d, 'Production network', { scope: CONTENT });
      await s.shot('knowledge-folder');
    });
    await s.part('vault', async () => {
      await openPage(d, 'openKnowledgeView');
      await see(d, 'Ubuntu patching', { scope: CONTENT });
      await s.shot('knowledge-vault', { region: 'window' });
      await press(d, 'Vault playbook', { scope: CONTENT });
      await see(d, 'New knowledge article');
      await s.shot('knowledge-new');
      await closeDialog(d);
    });
    await s.part('home', async () => {
      await openTab(d, HOME);
      await see(d, 'Agent learnings');
      await s.shot('knowledge-home');
    });
  },
});
