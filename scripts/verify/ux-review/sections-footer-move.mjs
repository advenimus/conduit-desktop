// Owner note of 2026-12-10: Home, Knowledge, Settings and the account row move from the Vaults footer to the bottom of the Chats pane.
// Works on the code before and after the move: it finds the controls by name and reports the pane each one sits in.

import { PASSWORD, launchReviewDevice } from './review-kit.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';

const CONTROLS = ['Home', 'Knowledge', 'Settings', 'Sign Out'];

function whereAreTheControls(d) {
  return d.page.evaluate((names) => {
    const pane = (el) => el?.closest('aside')?.getAttribute('aria-label') ?? null;
    const box = (el) => (el ? Object.fromEntries(Object.entries(el.getBoundingClientRect().toJSON()).map(([k, v]) => [k, Math.round(v)])) : null);
    const visible = (el) => el.getClientRects().length > 0;
    const find = (name) => [...document.querySelectorAll(`button[aria-label="${name}"]`)].find(visible);
    const scheduled = [...document.querySelectorAll('[data-cv-chat-list] button')].find((b) => /^Scheduled/.test(b.textContent.trim()) && visible(b));
    const signOut = find('Sign Out');
    return {
      panes: Object.fromEntries(names.map((n) => [n, pane(find(n))])),
      titles: Object.fromEntries(names.map((n) => [n, find(n)?.title ?? null])),
      scheduledRow: box(scheduled),
      signOutButton: box(signOut),
      accountFooter: box(document.querySelector('[data-cv-account-footer]')),
    };
  }, CONTROLS);
}

async function signedInDevice(ctx, rec) {
  const d = await launchReviewDevice(ctx, rec, 'ftr', null, { createVault: false, enterLocal: false });
  const user = await ctx.createUser('pro');
  await ctx.flows.waitForScreen(d, 'auth');
  await ctx.flows.signIn(d, user);
  await ctx.flows.createVault(d, vaultAt(ctx, 'ftr', `${rec.size}-${rec.mode}`), PASSWORD);
  await ctx.flows.waitForScreen(d, 'main');
  await ctx.ui.sleep(1200);
  return d;
}

async function confirmSignOutOpens(ctx, d, rec) {
  await ctx.ui.clickSelector(d, 'button[aria-label="Sign Out"]');
  await ctx.ui.waitForText(d, 'Sign out of Conduit?');
  await rec.shot(d, 'footer-sign-out-confirm', 'Sign out of Conduit? opened from the footer');
  await ctx.ui.clickText(d, 'Stay signed in', { exact: true });
}

async function settingsOpensFromGear(ctx, d) {
  await ctx.ui.clickSelector(d, 'button[aria-label="Settings"]');
  await ctx.ui.waitFor(async () => (await d.page.$('[data-cv-settings]')) !== null, { label: 'Settings from the gear' });
  await d.page.keyboard.press('Escape');
  await ctx.ui.sleep(500);
}

async function keyboardReaches(d) {
  await d.page.focus('button[aria-label="Home"]');
  await d.page.keyboard.press('Tab');
  const second = await d.page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  await d.page.keyboard.press('Tab');
  const third = await d.page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  return { afterHome: second, afterKnowledge: third };
}

export const footerMove = {
  id: 'footer-move',
  async run(ctx, rec) {
    const d = await signedInDevice(ctx, rec);
    const wide = (await d.page.$('[data-cv-shell-chats]')) !== null;
    rec.note('controls', await whereAreTheControls(d));
    if (wide) {
      await rec.shot(d, 'footer-panes', 'Chats, sessions and Vaults side by side, signed in');
      await confirmSignOutOpens(ctx, d, rec);
      await settingsOpensFromGear(ctx, d);
      rec.note('keyboard', await keyboardReaches(d));
      await rec.shot(d, 'footer-focus', 'Keyboard focus on the footer buttons');
      await ctx.ui.clickSelector(d, 'button[aria-label="Hide chats"]');
      await ctx.ui.sleep(500);
      rec.note('controls-chats-hidden', await whereAreTheControls(d));
      await rec.shot(d, 'footer-chats-hidden', 'Chats pane hidden: the footer stays in reach');
      await ctx.ui.clickSelector(d, 'button[aria-label="Hide vaults"]');
      await ctx.ui.sleep(500);
      rec.note('controls-both-hidden', await whereAreTheControls(d));
      await rec.shot(d, 'footer-both-hidden', 'Both side panes hidden');
      return;
    }
    await rec.shot(d, 'footer-rail-chats', 'The single rail on Chats');
    if ((await whereAreTheControls(d)).panes['Sign Out']) await confirmSignOutOpens(ctx, d, rec);
    await ctx.ui.clickText(d, 'Vaults', { exact: true, selector: '[data-cv-shell-rail] [role="radio"]' });
    await ctx.ui.sleep(400);
    rec.note('controls-rail-vaults', await whereAreTheControls(d));
    await rec.shot(d, 'footer-rail-vaults', 'The single rail on Vaults');
  },
};
