// The looks a person can pick: every icon pack (in the window, its menus and the login picker) and every
// color scheme. The pack is saved, so it is still there after a restart.

import { area } from '../area.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { launchStage, openAcme, openFolders } from '../stage.mjs';
import { HOME, iconPacksIn, openSsh, openTab, pressCss, see, until } from '../steps.mjs';
import { closePicker, iconPackAttributes, menuItemIcon, openPicker, pickerIconMarkup } from '../../restyle-flows.mjs';
import { rightClick } from '../../restyle-data.mjs';
import { openSettings, saveSettings } from '../../settings-flows.mjs';
import { waitFor } from '../../ui.mjs';

const DEVICE = 'rloo';
const CHOICES = { pack: '[data-cv-appearance="icon-pack"] [data-cv-choice]', scheme: '[data-cv-appearance="scheme"] [data-cv-choice]' };

const choicesOf = (d, css) => d.page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.getAttribute('data-cv-choice')), css);

async function pick(d, kind, choice) {
  await openSettings(d, 'appearance');
  await pressCss(d, `${CHOICES[kind]}[data-cv-choice="${choice}"]`);
  await saveSettings(d);
}

const packIs = (d, pack) => waitFor(async () => (await iconPackAttributes(d)).main === pack, { timeoutMs: 10_000, intervalMs: 50, label: `${d.name}: icon pack ${pack}` });

export default area({
  id: 'looks',
  title: 'Every icon pack, in the window, its menus and the login picker, and every color scheme',
  device: DEVICE,
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await openFolders(d, [folders.Production]);
    await openSsh(s.ctx, d, ids.web, SHELLS.web, ADDRESS.web);
    await openTab(d, HOME);
    await see(d, 'Favorites');
    await openSettings(d, 'appearance');
    const packs = await choicesOf(d, CHOICES.pack);
    const schemes = await choicesOf(d, CHOICES.scheme);
    const started = (await iconPackAttributes(d)).main;
    await saveSettings(d);
    await s.part('color schemes', async () => {
      for (const scheme of schemes) {
        await pick(d, 'scheme', scheme);
        await openSettings(d, 'appearance');
        await until(d, ([css, id]) => document.querySelector(`${css}[data-cv-choice="${id}"]`) !== null, [CHOICES.scheme, scheme], 'the schemes');
        await iconPacksIn(d);
        await s.shot(`scheme-${scheme}`, { region: false });
        await saveSettings(d);
      }
      await pick(d, 'scheme', schemes[0]);
    });
    await s.part('icon packs', async () => {
      const icons = [];
      for (const pack of packs) {
        await pick(d, 'pack', pack);
        await packIs(d, pack);
        let menuIcon = null;
        await s.menu(`pack-${pack}`, () => rightClick(d, '[data-sidebar-panel]', 'api-01'), { then: async () => (menuIcon = await menuItemIcon(d, 'Edit')) });
        await openPicker(d);
        const inPicker = await waitFor(async () => ((await iconPackAttributes(d)).picker === pack ? pickerIconMarkup(d) : null), { timeoutMs: 10_000, intervalMs: 50, label: `${d.name}: the picker uses ${pack}` });
        await closePicker(d);
        icons.push([menuIcon, inPicker]);
      }
      const kinds = (i) => new Set(icons.map((x) => x[i])).size;
      s.rule('packs', kinds(0) === packs.length, `${kinds(0)} different menu icons for ${packs.length} packs`);
      s.rule('packs', kinds(1) === packs.length, `${kinds(1)} different sets of picker icons for ${packs.length} packs`);
    });
    await s.part('after a restart', async () => {
      const last = packs.at(-1);
      if (last === started) throw new Error(`the last pack, ${last}, is the one a device starts with, so a restart proves nothing`);
      await s.ctx.quitDevice(d);
      const again = await launchStage(s.ctx, DEVICE, s.mode);
      await packIs(again, last).finally(() => s.ctx.quitDevice(again));
    });
  },
});
