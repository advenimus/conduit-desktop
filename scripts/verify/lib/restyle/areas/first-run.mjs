// The first-run tour, every step a free account sees, and What's New.

import { area } from '../area.mjs';
import { emit, press, see, seeElement, until } from '../steps.mjs';
import { enterLocalMode } from '../../flows.mjs';

/**
 * Loads the tour's still pictures before the tour opens. One that arrives with its step already up is now
 * and then drawn soft, and stays so.
 */
const loadStills = (d) => d.page.evaluate(async () => {
  const { getStepsForTier } = await import('/src/components/onboarding/onboarding-steps.ts');
  const stills = getStepsForTier('teams').filter((step) => step.media.kind === 'image').flatMap((step) => [step.media.dark, step.media.light]);
  window.__restyleStills = stills.map((src) => Object.assign(new Image(), { src }));
  await Promise.all(window.__restyleStills.map((i) => i.decode()));
});

const stepShown = (d) => d.page.evaluate(() => document.querySelector('[data-cv-tour-column] h2')?.innerText ?? null);

export default area({
  id: 'first-run',
  title: "The first-run tour, step by step, and What's New",
  device: 'rfir',
  async run(s) {
    const { d } = s;
    await enterLocalMode(d);
    await s.part('tour', async () => {
      await loadStills(d);
      await emit(d, 'conduit:replay-onboarding');
      await seeElement(d, '[data-cv-tour-column] h2');
      for (let n = 1; ; n++) {
        await s.shot(`tour-${n}`, { region: 'window' });
        if (!(await d.page.evaluate(() => [...document.querySelectorAll('[data-cv-tour-footer] button')].some((b) => b.innerText.trim() === 'Next')))) break;
        const before = await stepShown(d);
        await press(d, 'Next', { scope: '[data-cv-tour-footer]' });
        await until(d, (was) => (document.querySelector('[data-cv-tour-column] h2')?.innerText ?? was) !== was, before, 'the next step');
      }
      await press(d, 'Get started', { scope: '[data-cv-tour-footer]' });
      await until(d, () => document.querySelector('[data-cv-tour-column]') === null, null, 'the tour is over');
    });
    await s.part("what's new", async () => {
      await emit(d, 'conduit:whats-new');
      await see(d, "What's new");
      await until(d, () => document.querySelector('[data-dialog-content] img') !== null, null, 'its picture');
      await s.shot('whats-new');
    });
  },
});
