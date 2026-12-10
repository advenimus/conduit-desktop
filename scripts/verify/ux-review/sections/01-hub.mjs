import path from 'node:path';
import fs from 'node:fs';
import { vaultDir, createVaultShowing, VAULT_PASSWORD } from '../../lib/restyle-data.mjs';
import { clickText, waitForText, sleep } from '../../lib/ui.mjs';

export default async (h) => {
  const { ctx, d } = h;
  await ctx.flows.waitForScreen(d, 'auth');
  await h.shot('auth');
  await ctx.flows.signIn(d, h.user);
  await ctx.flows.waitForScreen(d, 'hub');
  await sleep(800);
  await h.shot('hub-empty');
  const file = path.join(vaultDir(d), 'Northwind Infrastructure.conduit');
  h.vaultFile = file;
  await createVaultShowing(d, file, { onDialog: () => h.shot('create-vault-dialog') });
  await ctx.flows.waitForScreen(d, 'main');
  await sleep(800);
  await h.shot('main-new-empty-vault');
};
