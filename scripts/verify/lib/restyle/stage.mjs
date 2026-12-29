// The devices of the restyle suite: the fixed clock, the provider stand-ins (never a real Claude Code or
// Codex), a cursor that does not blink, a window of a known size at the screen's top left, and the
// Acme Infrastructure vault with its sample entries.

import { createVault, enterLocalMode, waitForScreen } from '../flows.mjs';
import { launchInMode } from '../restyle-flows.mjs';
import { ACME, VAULT_PASSWORD, selectEntry, vaultPath, withStores } from '../restyle-data.mjs';
import { fillPromo } from '../promo-data.mjs';
import { mainEval, waitFor, withTimeout } from '../ui.mjs';
import { SCALE } from './camera.mjs';
import { listenToTerminals } from './steps.mjs';
import { ZONE, clockOffset, shiftPageClock } from './clock.mjs';

export const WIDE = Object.freeze({ width: 1360, height: 850 });
/** The narrow window every screen has to survive. The app itself stops at 1024. */
export const NARROW = Object.freeze({ width: 860, height: 700 });

const STILL_TERMINAL = Object.freeze({ fontSize: 14, scrollback: 10000, cursorBlink: false, fontFamily: '' });
const DEFAULT_TAPES = Object.freeze({ claude: ['chat-modes'], codex: ['stream-reply'] });

/**
 * Sizes the main window's page and puts the window against the top right of the screen: a popup menu opened
 * near the window's right edge then turns left, into the picture.
 */
export async function sizeWindow(device, { width, height }) {
  await mainEval(device, ({ BrowserWindow, screen }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('.html') && !w.webContents.getURL().startsWith('data:') && w.isVisible());
    win.setMinimumSize(size.width, size.height);
    const { workArea } = screen.getPrimaryDisplay();
    win.setContentSize(size.width, size.height);
    win.setPosition(workArea.x + workArea.width - win.getBounds().width, workArea.y);
    return true;
  }, { width, height }, { label: 'size the window' });
  await waitFor(() => device.page.evaluate((s) => window.innerWidth === s.width && window.innerHeight === s.height, { width, height }), { timeoutMs: 10_000, intervalMs: 50, label: `${device.name}: ${width}x${height}` });
}

/**
 * The chat list takes a saved chat's time from its file, which the fixed clock does not reach: those times
 * are moved like every other.
 */
function moveChatTimes(device, offset) {
  return mainEval(device, ({ ipcMain }, by) => {
    const list = ipcMain._invokeHandlers.get('chat_list');
    ipcMain.removeHandler('chat_list');
    ipcMain.handle('chat_list', async (...args) => {
      const answer = await list(...args);
      const today = Date.now() - 86_400_000;
      return { ...answer, chats: answer.chats.map((c) => (c.updatedAt > today ? c : { ...c, updatedAt: c.updatedAt + by })) };
    });
    return true;
  }, offset, { label: 'move chat times' });
}

/**
 * Launches device `name` in `mode`. `tapes` are the stand-ins' recordings, `settings` and `env` go to the
 * device, and `realClock` leaves the time alone (a signed-in device: the server's time is real).
 */
export async function launchStage(ctx, prefix, mode, { size = WIDE, tapes = DEFAULT_TAPES, settings = {}, env = {}, realClock = false } = {}) {
  const standIns = ctx.providerStandIns(tapes);
  const offset = realClock ? null : clockOffset();
  const device = await launchInMode(ctx, prefix, mode, {
    args: [`--force-device-scale-factor=${SCALE}`],
    env: { ...standIns.env, CV_HOSTNAME: 'Studio Mac', TZ: ZONE, ...(offset === null ? {} : { CV_CLOCK: String(offset) }), ...env },
    settings: { session_defaults_terminal: STILL_TERMINAL, ...settings },
  });
  if (offset !== null) {
    await device.app.context().addInitScript(shiftPageClock, offset);
    await withTimeout(device.page.evaluate(shiftPageClock, offset), 5_000, `${device.name}: page clock`);
    await moveChatTimes(device, offset);
  }
  await sizeWindow(device, size);
  await listenToTerminals(device);
  device.page.setDefaultTimeout(10_000);
  device.standIns = standIns;
  return device;
}

/** The filled vault open, in local mode unless `signedIn`. Returns {ids, folders}. */
export async function openAcme(device, { signedIn = false } = {}) {
  if (!signedIn) await enterLocalMode(device);
  await createVault(device, vaultPath(device, ACME), VAULT_PASSWORD);
  await waitForScreen(device, 'main');
  return fillPromo(device);
}

/** Opens exactly these folders (ids) of the vault tree, with nothing selected. */
export function openFolders(device, ids) {
  return waitFor(() => device.page.evaluate((wanted) => {
    const rows = [...document.querySelectorAll('[data-sidebar-panel] [role=treeitem][aria-expanded]')].filter((r) => r.getClientRects().length > 0);
    const wrong = rows.find((r) => wanted.includes(r.getAttribute('data-node-id')) !== (r.getAttribute('aria-expanded') === 'true'));
    if (!wrong) return rows.length > 0;
    wrong.querySelector('[data-cv-tree-twistie]').click();
    return false;
  }, ids), { timeoutMs: 10_000, intervalMs: 60, label: `${device.name}: tree folders open` }).then(() => selectEntry(device, null));
}

/** Shows or hides the side panes. */
export function showPanes(device, { chats, vaults }) {
  return withStores(device, (want, s) => {
    const shell = s.sidebar.getState();
    if (want.chats !== undefined && shell.chatsOpen !== want.chats) shell.toggleChats();
    if (want.vaults !== undefined && s.sidebar.getState().vaultsOpen !== want.vaults) s.sidebar.getState().toggleVaults();
    return true;
  }, { chats, vaults }, { label: 'side panes' });
}
