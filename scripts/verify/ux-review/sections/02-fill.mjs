import { fillReview } from '../fixtures.mjs';
import { sleep } from '../../lib/ui.mjs';
import { setSidebar } from '../../lib/restyle-data.mjs';

export default async (h) => {
  h.ids = await fillReview(h.d, { siteUrl: h.site.url });
  await setSidebar(h.d, 'docked');
  await sleep(600);
  await h.shot('tree-collapsed');
  return h.ids;
};
