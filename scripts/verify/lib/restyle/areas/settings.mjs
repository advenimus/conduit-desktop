// Settings: every page, from the top and, where it scrolls, further down.

import { area } from '../area.mjs';
import { closeDialog, iconPacksIn, press, pressCss, see, until } from '../steps.mjs';
import { NARROW, WIDE, openAcme, sizeWindow } from '../stage.mjs';
import { openSettings } from '../../settings-flows.mjs';

export const ROOT = '[data-cv-settings]';
/** [the page's row in the nav, its picture name] */
const PAGES = [
  ['General', 'general'],
  ['Appearance', 'appearance'],
  ['Chats and agents', 'chats-and-agents'],
  ['Memory', 'memory'],
  ['All vaults', 'vaults'],
  ['Security', 'security'],
  ['Backup', 'backup'],
  ['Sync', 'sync'],
  ['Terminal', 'terminal'],
  ['SSH', 'ssh'],
  ['RDP', 'rdp'],
  ['Web', 'web'],
  ['Phone', 'phone'],
  ['Team', 'team'],
  ['Account', 'account'],
];
const MOST_SCREENS = 4;

/** In a page: scrolls the open page of Settings to its `n`th screenful. Returns false past its end. */
function scrollPageInPage({ root, n }) {
  const nav = document.querySelector(`${root} [data-cv-settings-nav]`);
  const el = [...document.querySelectorAll(`${root} *`)].find((e) => !nav.contains(e) && !e.contains(nav) && e.scrollHeight > e.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(e).overflowY));
  if (!el) return n === 0;
  const screen = el.clientHeight - 40;
  const last = Math.ceil((el.scrollHeight - el.clientHeight) / screen);
  if (n > last) return false;
  el.scrollTop = n * screen;
  return true;
}

/** Turns Settings to the page whose row in the nav is `label`, and waits for that page's title. */
export async function turnTo(d, label) {
  await press(d, label, { scope: `${ROOT} [data-cv-settings-nav]` });
  await until(d, ([root, title]) => {
    const nav = document.querySelector(`${root} [data-cv-settings-nav]`);
    return [...document.querySelectorAll(`${root} h1, ${root} h2, ${root} h3`)].some((h) => !nav.contains(h) && h.innerText.trim() === title);
  }, [ROOT, label], `the ${label} page`);
}

export default area({
  id: 'settings',
  title: 'Settings, every page',
  device: 'rset',
  async run(s) {
    const { d } = s;
    await openAcme(d);
    await openSettings(d, 'general');
    for (const [label, name] of PAGES) {
      await s.part(name, async () => {
        if (label !== 'General') await turnTo(d, label);
        if (name === 'appearance') await iconPacksIn(d);
        for (let n = 0; n < MOST_SCREENS; n++) {
          if (!(await d.page.evaluate(scrollPageInPage, { root: ROOT, n }))) break;
          await s.shot(`settings-${name}${n === 0 ? '' : `-${n + 1}`}`, { region: n === 0 ? 'dialog' : false });
        }
      });
    }
    await s.part('unsaved changes', async () => {
      await turnTo(d, 'Appearance');
      await pressCss(d, `${ROOT} [data-cv-appearance="icon-pack"] [data-cv-choice="tabler"]`);
      await press(d, 'Cancel');
      await see(d, 'Discard your changes?');
      await s.shot('settings-discard');
      await press(d, 'Discard');
    });
    await s.part('narrow', async () => {
      await sizeWindow(d, NARROW);
      await openSettings(d, 'ai/agent');
      await see(d, 'External agents', { scope: ROOT });
      await s.shot('settings-narrow', { region: false });
      await closeDialog(d);
      await sizeWindow(d, WIDE);
    });
  },
});
