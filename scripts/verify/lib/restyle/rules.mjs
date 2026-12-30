// Layout rules the app keeps whatever it looks like. Each returns pass, fail or n/a (nothing on the
// screen for it to check). They compare parts of the window with each other, never with a fixed size, so
// a new size for every bar passes and one bar out of line fails.

import { openParts } from './camera.mjs';

export const RULES = Object.freeze(['bars', 'panes', 'vaults', 'tabs', 'dialog', 'width', 'freeze']);

/** In a page: every rule but `freeze`: [{rule, status, detail}]. */
export function rulesInPage() {
  const visible = (el) => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const all = (css, root = document) => [...root.querySelectorAll(css)].filter(visible);
  const rect = (el) => el.getBoundingClientRect();
  const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
  const px = (n) => `${Math.round(n * 10) / 10}px`;
  const verdict = (rule, problems, checked = true) => ({ rule, status: !checked ? 'n/a' : problems.length === 0 ? 'pass' : 'fail', detail: problems.join('; ') });
  const [W, H] = [window.innerWidth, window.innerHeight];

  const bars = () => {
    const tabbars = all('[data-tabbar]');
    const top = tabbars.length > 0 ? Math.min(...tabbars.map((b) => rect(b).top)) : null;
    const row = [...tabbars.filter((b) => near(rect(b).top, top)), ...all('[data-cv-pane-header]')].map(rect);
    const heights = [...new Set(row.map((r) => Math.round(r.height)))];
    const tops = [...new Set(row.map((r) => Math.round(r.top)))];
    const problems = [];
    if (heights.length > 1) problems.push(`the top bars are ${heights.join(', ')}px high`);
    if (tops.length > 1) problems.push(`the top bars start at ${tops.join(', ')}px`);
    return verdict('bars', problems, row.length > 1);
  };

  const panes = () => {
    const [vaults, chats] = [all('[data-cv-shell-vaults]')[0], all('[data-cv-shell-chats]')[0]];
    const rail = all('[data-cv-shell-rail]')[0];
    const problems = [];
    if (rail && !near(rect(rail).left, 0)) problems.push(`the side rail starts at ${px(rect(rail).left)}`);
    if (!rail && chats && !near(rect(chats).left, 0)) problems.push(`the chats pane starts at ${px(rect(chats).left)}`);
    if (!rail && vaults && !near(rect(vaults).right, W)) problems.push(`the vaults pane ends at ${px(rect(vaults).right)} of ${W}px`);
    return verdict('panes', problems, Boolean(vaults || chats || rail));
  };

  const vaults = () => {
    const panel = all('[data-sidebar-panel]')[0];
    const [head, search, footer] = ['header', 'search', 'footer'].map((n) => panel && all(`[data-cv-sidebar-${n}]`, panel)[0]);
    if (!panel || !footer) return verdict('vaults', [], false);
    const order = [head, search, footer].filter(Boolean).map((el) => rect(el).top);
    const problems = [];
    if (order.some((t, i) => i > 0 && t < order[i - 1])) problems.push('header, search and footer are out of order');
    if (!near(rect(footer).bottom, rect(panel).bottom)) problems.push(`the footer ends at ${px(rect(footer).bottom)}, the panel at ${px(rect(panel).bottom)}`);
    return verdict('vaults', problems);
  };

  const tabs = () => {
    const problems = [];
    const list = all('[data-tabbar] [data-cv-tab]');
    for (const tab of list) {
      const bar = tab.closest('[data-tabbar]');
      const [t, b] = [rect(tab), rect(bar)];
      const scrolls = tab.parentElement.scrollWidth > tab.parentElement.clientWidth + 1;
      if (t.top < b.top - 0.5 || t.bottom > b.bottom + 0.5) problems.push(`tab "${tab.innerText.trim()}" is higher than its bar`);
      if (!scrolls && (t.left < b.left - 0.5 || t.right > b.right + 0.5)) problems.push(`tab "${tab.innerText.trim()}" is outside its bar`);
      const close = tab.querySelector('.cv-tab-close');
      if (visible(close) && (rect(close).left < t.left - 0.5 || rect(close).right > t.right + 0.5)) problems.push(`the close button of "${tab.innerText.trim()}" is outside its tab`);
    }
    return verdict('tabs', problems, list.length > 0);
  };

  const dialog = () => {
    const open = all('[data-dialog-content]');
    const problems = open.map(rect).filter((r) => r.left < -0.5 || r.top < -0.5 || r.right > W + 0.5 || r.bottom > H + 0.5)
      .map((r) => `a dialog reaches ${px(r.left)}, ${px(r.top)} to ${px(r.right)}, ${px(r.bottom)} in a ${W}x${H} window`);
    return verdict('dialog', problems, open.length > 0);
  };

  const width = () => {
    const el = document.scrollingElement;
    return verdict('width', el.scrollWidth > W ? [`the page is ${el.scrollWidth}px wide in a ${W}px window`] : []);
  };

  return [bars(), panes(), vaults(), tabs(), dialog(), width()];
}

/** In a page: whether a dialog is open, and how many holders keep the web pages frozen (the app's own hook). */
function freezeFactsInPage() {
  const dialog = [...document.querySelectorAll('[data-dialog-content], [role=dialog]')].some((el) => el.getClientRects().length > 0);
  return { dialog, holders: window.__conduitFreeze().length };
}

/** A dialog over a web page: the native page is off the window, since it would draw over the dialog. */
async function freezeRule(device, webSession) {
  const result = (status, detail = '') => ({ rule: 'freeze', status, detail });
  if (!webSession) return result('n/a');
  const facts = await device.page.evaluate(freezeFactsInPage);
  if (!facts.dialog) return result('n/a');
  const web = (await openParts(device)).filter((p) => p.role === 'web');
  if (facts.holders > 0 && web.length === 0) return result('pass');
  return result('fail', `a dialog is open with ${facts.holders} freeze holder(s) and ${web.length} web page(s) still on the window`);
}

export async function checkRules(device, { webSession = false } = {}) {
  return [...(await device.page.evaluate(rulesInPage)), await freezeRule(device, webSession)];
}
