// A dialog opened from the chat list survives the window crossing the width where the Chats and Vaults
// panes fold into one rail (the list is then drawn in another place). The window is made wide, the
// New scheduled chat dialog is opened and filled, the window is narrowed past the fold and widened again,
// and the dialog and its typed text must still be there each time.

import { vaultAt } from './scenario-helpers.mjs';

const PASSWORD = 'verify-chat-list-resize-password-1';
const DIALOG = '[data-dialog-content]';

export function sizeWindow(ctx, device, w, h) {
  return ctx.ui.mainEval(device, ({ BrowserWindow }, s) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('.html'));
    win.setMinimumSize(1024, 700);
    win.setContentSize(s.w, s.h);
  }, { w, h }, { label: `size the window to ${w}x${h}` }).then(() =>
    ctx.ui.waitFor(async () => (await device.page.evaluate(() => window.innerWidth)) === w, { label: `the window ${w} wide` }));
}

const typed = (device) => device.page.evaluate((css) => document.querySelector(`${css} input[aria-label="Name"]`)?.value ?? null, DIALOG);

export async function dialogSurvivesResize(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await ctx.launchDevice('ch31', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch31'), PASSWORD);
  await sizeWindow(ctx, device, 1440, 900);

  await ctx.ui.clickSelector(device, '[data-cv-chat-list] [data-cv-scheduled-toggle]');
  await ctx.ui.clickText(device, 'New scheduled chat', { exact: true, selector: '[data-cv-chat-list] button' });
  await ctx.ui.waitFor(async () => (await device.page.$(DIALOG)) !== null, { label: 'the New scheduled chat dialog' });
  await ctx.ui.typeInto(device, `${DIALOG} input[aria-label="Name"]`, 'Weekly report');

  await sizeWindow(ctx, device, 1024, 700);
  ctx.checkEqual(await typed(device), 'Weekly report', 'past the fold the dialog is still open with its typed name');
  await sizeWindow(ctx, device, 1440, 900);
  ctx.checkEqual(await typed(device), 'Weekly report', 'back at the wide size it is still open with its typed name');
  ctx.step('the dialog and its typed text survived the window crossing the fold both ways');
}
