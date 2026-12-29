// Dialogs the menus and pages open: connections, folders, tools, vaults, questions, sync.

import { area } from '../area.mjs';
import { START } from '../clock.mjs';
import { openAcme, openFolders } from '../stage.mjs';
import { answerCalls, closeDialog, dialogs, emit, see } from '../steps.mjs';
import { rightClick, selectEntry } from '../../restyle-data.mjs';
import { vaultRowMenu } from '../../ui-forms.mjs';
import { mainEval } from '../../ui.mjs';

const DIALOG = '[data-dialog-content]';
const ACME = 'Acme Infrastructure';
const MAC = 'Office iMac';
const FILE = `${ACME}.conduit`;

const tell = (d, channel, payload) => mainEval(d, ({ BrowserWindow }, m) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(m.channel, m.payload);
  return true;
}, { channel, payload }, { label: `send ${channel}` });

/** Answers the next popup menu with item `id`, as if the person had picked it. */
const answerMenu = (d, id) => answerCalls(d, { show_context_menu_popup: id });

const setSync = (d, state) => d.page.evaluate(async (next) => {
  const { useSyncStore } = await import('/src/stores/syncStore.ts');
  useSyncStore.setState(next);
}, state);

/** Every random number the page asks for is the same, so a generated password is too. */
const fixRandom = (d) => d.page.evaluate(() => {
  crypto.getRandomValues = (list) => {
    for (let i = 0; i < list.length; i++) list[i] = (i * 2_654_435_761 + 97) % 4_294_967_291;
    return list;
  };
});

const question = (over) => ({
  request_id: 'restyle-question', kind: 'normal', choices: ['once', 'deny'], vault: { id: 'v1', name: ACME }, agent_name: 'claude-code', self_declared: true, mode: 'ask_for_changes', chat: null,
  detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'sudo systemctl restart nginx' }, ...over,
});

export default area({
  id: 'dialogs',
  title: 'Dialogs: Quick Connect, folders, tools, import and export, vaults, questions from agents, sync',
  device: 'rdia',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await openFolders(d, [folders.Production]);
    await fixRandom(d);
    /** Opens a dialog, waits for its words, takes its picture and closes it. */
    const take = (name, open, text, { close, before } = {}) => s.part(name, async () => {
      await open();
      await see(d, text, { scope: DIALOG });
      await before?.();
      await s.shot(name);
      await closeDialog(d, close);
    });
    const event = (type, detail) => () => emit(d, type, detail);

    await take('quick-connect', event('conduit:quick-connect'), 'Quick Connect');
    await take('folder-new', event('conduit:new-folder'), 'Folder name');
    await take('folder-edit', event('conduit:edit-folder', folders.Production), 'Edit folder');
    await take('move-to', async () => {
      await answerMenu(d, 'move_to');
      await rightClick(d, '[data-sidebar-panel]', 'api-01');
    }, 'Move');
    await take('delete-entry', async () => {
      await selectEntry(d, ids.lb);
      await emit(d, 'conduit:delete-selected');
    }, 'Delete lb-01?');
    await selectEntry(d, null);

    await take('password-generator', event('conduit:password-generator'), 'Password generator');
    await take('ssh-key-generator', event('conduit:ssh-key-generator'), 'SSH key generator');
    await take('import-rdm', event('conduit:import-rdm'), 'Import from Remote Desktop Manager');
    await take('import-conduit', event('conduit:import-export'), 'Import from a Conduit export');
    await take('export', event('conduit:export-vault'), 'Export vault');
    await s.part('export-folders', async () => {
      await event('conduit:export-vault')();
      await see(d, 'Export vault', { scope: DIALOG });
      await d.page.getByRole('radio', { name: 'Chosen folders' }).check();
      await see(d, 'Production', { scope: DIALOG });
      await s.shot('export-folders', { added: true });
      await closeDialog(d);
    });
    await take('about', event('conduit:about'), 'About Conduit', { close: ['Close'] });
    await take('feedback', event('conduit:open-feedback'), 'feedback');
    await take('bug-report', () => tell(d, 'menu-action', 'submit-bug'), 'bug');
    await take('keyboard-shortcuts', () => tell(d, 'menu-action', 'keyboard-shortcuts'), 'Keyboard shortcuts');

    await take('vault-rename', () => vaultRowMenu(d, 'rename'), 'Rename vault');
    await take('vault-change-password', () => vaultRowMenu(d, 'change-password'), 'Change password');
    await take('vault-remove', () => vaultRowMenu(d, 'remove'), 'Remove from list');
    await take('vault-trust', () => d.page.evaluate(async (name) => {
      const [{ useTrustStore }, { useVaultStore }] = await Promise.all([import('/src/stores/trustStore.ts'), import('/src/stores/vaultStore.ts')]);
      useTrustStore.getState().ask({ vaultId: useVaultStore.getState().openVaults[0].id, name, kind: 'personal' });
    }, ACME), `Let agents use ${ACME}?`);
    await take('vault-lock-warning', () => d.page.evaluate(async (name) => {
      const { useLockWarningStore } = await import('/src/stores/lockWarningStore.ts');
      useLockWarningStore.setState({ asking: { vaultName: name, chats: [{ chatId: 'c1', title: 'The shop feels slow today', sessions: ['db-01', 'web-01'] }], articles: ['Restart the web stack'], answer: () => useLockWarningStore.setState({ asking: null }) } });
    }, ACME), `Lock ${ACME}?`);

    const ask = (name, q, text) => s.part(name, async () => {
      await tell(d, 'mcp:approval_request', q);
      await see(d, text, { scope: DIALOG });
      await s.shot(name);
      await tell(d, 'mcp:approval_resolved', { request_id: q.request_id });
      await dialogs(d, 0);
    });
    await ask('agent-question', question(), 'systemctl restart nginx');
    await ask('agent-reveal', question({
      request_id: 'restyle-reveal', kind: 'always_ask',
      detail: { type: 'reveal', secret_kind: 'credential', target_id: ids.admin, target_name: 'Domain Admin', owner_name: null, purpose: 'Sign in to DC-01 to read the event log' },
    }), 'event log');

    await take('sync-recently-deleted', () => setSync(d, { view: { kind: 'recently-deleted' } }), 'Show items deleted more than 30 days ago');
    await take('sync-other-copies', () => setSync(d, { view: { kind: 'other-copies' } }), 'Scan again');
    await s.part('sync-review', async () => {
      await setSync(d, { view: { kind: 'review', row: null } });
      await see(d, 'Review changes', { scope: DIALOG });
      await s.shot('sync-review');
      await closeDialog(d, ['Close']);
    });
    const raise = (name, state, text) => s.part(name, async () => {
      await setSync(d, state);
      await see(d, text, { scope: DIALOG });
      await s.shot(name);
      await setSync(d, Object.fromEntries(Object.keys(state).map((k) => [k, k === 'releaseDialogOpen' ? false : null])));
      await dialogs(d, 0);
    });
    const holder = { deviceId: 'd2', deviceName: MAC, platform: 'darwin', fileName: FILE, fileId: null, location: null, lastActiveMs: START - 25 * 60_000, busySessions: 1, busyJobs: 0 };
    await raise('sync-in-use-elsewhere', { sessionConflict: { lineageId: 'x', holders: [holder], answerByMs: START + 3_600_000, cause: 'vault_limit', deviceCap: null } }, `Also open on ${MAC}`);
    await raise('sync-locked-elsewhere', { displaced: { lineageId: 'x', reason: 'takeover', byDeviceName: MAC, openConnections: 2, runningJobs: 0, changesSaved: true, fileName: FILE, minVersion: null, released: false, deviceCap: null } }, MAC);
    await raise('sync-release', { releaseDialogOpen: true }, 'Release this vault?');
    await s.part('sync-password-changed', async () => {
      await emit(d, 'conduit:unlock-vault');
      await see(d, 'Unlock vault', { scope: DIALOG });
      await setSync(d, { openError: { code: 'VAULT_PASSWORD_CHANGED_ELSEWHERE', changedByDeviceName: MAC, changedMs: START - 3 * 3_600_000, needsPreviousPassword: true, deleteBiometric: false } });
      await see(d, 'Master password changed', { scope: DIALOG });
      await s.shot('sync-password-changed');
      await setSync(d, { openError: null });
      await closeDialog(d);
    });
  },
});
