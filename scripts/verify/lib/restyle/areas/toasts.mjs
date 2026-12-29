// The messages in the window's corner (a window of their own): every kind, with and without a dialog open.

import { area } from '../area.mjs';
import { openAcme } from '../stage.mjs';
import { HOME, closeDialog, emit, openTab, see } from '../steps.mjs';
import { devOrigin, listWindows, windowRole } from '../../window-capture.mjs';
import { mainEval, waitFor } from '../../ui.mjs';

const TOASTS = { parts: ['menu', 'overlay'], controlsOf: 'overlay' };

/** The toast window shows only while the main window has focus, which a hidden test window never gets. */
const focusMain = async (d) => {
  const main = (await listWindows(d)).find((w) => w.role === 'main');
  return mainEval(d, ({ BrowserWindow }, id) => {
    const win = BrowserWindow.fromId(id);
    win.isFocused = () => true;
    win.emit('focus');
    return true;
  }, main.id, { label: 'focus the main window' });
};

const overlayText = async (d) => {
  const page = d.app.windows().find((p) => windowRole(p.url(), devOrigin(d)) === 'overlay');
  return page ? page.evaluate(() => document.body.innerText) : '';
};

const shown = (d, text, timeoutMs = 10_000) => waitFor(async () => {
  await focusMain(d);
  return (await overlayText(d)).includes(text) && (await listWindows(d)).some((w) => w.role === 'overlay');
}, { timeoutMs, intervalMs: 80, label: `${d.name}: the message "${text}"` });

const show = (d, list) => d.page.evaluate(async (all) => {
  const { toast } = await import('/src/components/common/Toast.tsx');
  globalThis.__cvToastIds = all.map(([kind, title, options]) => toast[kind](title, { persistent: true, ...options, actions: (options.actions ?? []).map((a) => ({ ...a, onClick: () => {} })) }));
}, list);
const clear = (d) => d.page.evaluate(async () => {
  const { toast } = await import('/src/components/common/Toast.tsx');
  for (const id of globalThis.__cvToastIds ?? []) toast.dismiss(id);
});

/** Shows `list` and waits until its last message is drawn. The first messages can reach the toast window before its page listens, so they are shown again then. */
async function showDrawn(d, list, text) {
  for (let tries = 4; ; tries--) {
    await show(d, list);
    if (await shown(d, text, tries > 1 ? 2_000 : 10_000).catch((err) => (tries > 1 ? false : Promise.reject(err)))) return;
    await clear(d);
  }
}

const PLAIN = [
  ['success', 'Username copied', {}],
  ['info', 'Your plan has changed', { message: 'Relaunch to apply all updates.', actions: [{ label: 'Relaunch', variant: 'primary' }] }],
  ['warning', 'Sync paused', { message: 'The vault folder is not reachable. Changes are kept on this device.', actions: [{ label: 'Retry' }] }],
  ['error', 'No password available', {}],
];
const ASKS = [
  ['waiting', 'The shop feels slow today needs you', { message: 'Run a command on db-01?', actions: [{ label: 'Allow once', variant: 'primary' }, { label: 'Deny' }, { label: 'Open chat' }] }],
];

const update = (d, channel, payload) => mainEval(d, ({ BrowserWindow }, m) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(m.channel, m.payload);
  return true;
}, { channel, payload }, { label: channel });

export default area({
  id: 'toasts',
  title: 'Messages: every kind, one that asks, updates, and beside a dialog',
  device: 'rtoa',
  async run(s) {
    const { d } = s;
    await openAcme(d);
    await openTab(d, HOME);
    await see(d, 'Favorites');
    await s.part('kinds', async () => {
      await showDrawn(d, PLAIN, 'No password available');
      await s.shot('toasts', TOASTS);
      await emit(d, 'conduit:quick-connect');
      await see(d, 'Saved login');
      await s.shot('toasts-beside-dialog', TOASTS);
      await closeDialog(d);
      await clear(d);
    });
    await s.part('asks', async () => {
      await showDrawn(d, ASKS, 'needs you');
      await s.shot('toast-needs-you', TOASTS);
      await clear(d);
    });
    await s.part('updates', async () => {
      await update(d, 'update:available', { version: '9.9.0', body: null, date: null });
      await update(d, 'update:progress', { percent: 42 });
      await shown(d, '42%');
      await s.shot('toast-update-downloading', TOASTS);
      await update(d, 'update:downloaded', { version: '9.9.0' });
      await shown(d, 'Restart now');
      await s.shot('toast-update-ready', TOASTS);
      await update(d, 'update:error', { message: 'x' });
      await shown(d, 'Update failed');
      await s.shot('toast-update-failed', TOASTS);
    });
  },
});
