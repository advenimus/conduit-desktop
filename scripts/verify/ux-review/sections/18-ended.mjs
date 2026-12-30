import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
const panel = (d) => d.page.evaluate(() => document.querySelector('[data-cv-open-sessions]')?.innerText ?? '(no open sessions list)');
export default async (h) => {
  const out = {};
  out.before = await panel(h.d);
  h.ssh.dropClients();
  await sleep(2500);
  out.afterDrop = await panel(h.d);
  await shot(h, 'session-ssh-ended');
  return out;
};
