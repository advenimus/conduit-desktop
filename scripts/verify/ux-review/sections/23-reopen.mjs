import { VAULT_PASSWORD } from '../../lib/restyle-data.mjs';
export default async (h) => {
  const r = await h.ctx.flows.openVault(h.d, h.vaultFile, VAULT_PASSWORD);
  return { r, screen: await h.ctx.flows.currentScreen(h.d), sessions: await h.d.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((t) => t.innerText)) };
};
