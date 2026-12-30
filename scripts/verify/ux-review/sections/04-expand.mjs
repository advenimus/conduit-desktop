import { expandAll } from '../helpers.mjs';
export default async (h) => {
  await expandAll(h.d);
  await h.shot('tree-expanded');
};
