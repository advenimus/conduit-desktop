// Vault ownership steps shared by the ownership and trust suites: accounts signed in on devices,
// a shared vault that one account owns and another uses during grace, ending grace by backdating
// rows as the server tests do, and releasing a vault from Sync settings.

import fs from 'node:fs';
import path from 'node:path';
import { withPrivateCopy } from './sync-files.mjs';
import { waitForDialog } from './sync-flows.mjs';
import { openSettings, readSyncTab, cancelSettings } from './settings-flows.mjs';
import { clickInDialog, waitForToast } from './ui-forms.mjs';
import { SELECTORS } from './selectors.mjs';

export const OWNER_PASSWORD = 'verify-owner-password-1';
export const HEARTBEAT_MS = 45_000;
const DAY_S = 86_400;

export const scratch = (ctx) => path.join(ctx.run.runDir, 'scratch');

export function vaultIn(ctx, scenario, name = 'Vault.conduit') {
  const dir = path.join(ctx.cloudDir, scenario);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

export async function signedIn(ctx, role, names) {
  const user = await ctx.createUser(role);
  const devices = await Promise.all(names.map((n) => ctx.launchDevice(n)));
  await Promise.all(devices.map((d) => ctx.flows.signIn(d, user)));
  ctx.step(`${names.join(', ')} signed in as ${role} ${user.email}`);
  return { user, devices };
}

export async function lineageOf(ctx, device) {
  const s = await ctx.waitFor(async () => (await ctx.ui.readSyncState(device))?.vault ?? null, { timeoutMs: 20_000, label: `${device.name}: open vault` });
  return s.lineageId;
}

export function ownerRow(ctx, lineage) {
  return ctx.rows('personal_vault_owners', { vault_key: lineage }, { columns: 'owner_id, owner_since, grace_started_at, released_by' }).then((rows) => rows[0] ?? null);
}

export function waitOwnership(ctx, device, kind, timeoutMs = HEARTBEAT_MS) {
  return ctx.waitFor(async () => {
    const o = (await ctx.ui.readSyncState(device))?.ownership ?? null;
    return o?.kind === kind ? o : null;
  }, { timeoutMs, intervalMs: 1_000, label: `${device.name}: ownership ${kind}` });
}

/** Moves a vault's owner_since back, so its owner may release it. */
export function backdateOwnerSince(ctx, lineage, days) {
  return ctx.shiftBack('personal_vault_owners', 'owner_since', { vault_key: lineage }, days * DAY_S);
}

/** Ends the vault and pair grace clocks (15 days back), as the SQL tests do. */
export async function endGrace(ctx, lineage, a, b) {
  await ctx.shiftBack('personal_vault_owners', 'grace_started_at', { vault_key: lineage }, 15 * DAY_S);
  const [lo, hi] = [a.id, b.id].sort();
  await ctx.shiftBack('personal_vault_guest_grace', 'started_at', { account_lo: lo, account_hi: hi }, 15 * DAY_S);
  ctx.step('grace clocks moved back 15 days');
}

/** The provisional `_sync/owner/account` value in a vault file, read through a private copy. */
export function ownerTagOf(file, scratchDir) {
  return withPrivateCopy(file, scratchDir, (db) => {
    const rows = db.prepare(
      `select s.value, s.hlc_ms, s.hlc_c, s.dev from sync_sibling s join sync_rowkey k on k.rid = s.rid where k.row_id = 'owner' and s.reg = 'account'`,
    ).all();
    const top = rows.sort((x, y) => x.hlc_ms - y.hlc_ms || x.hlc_c - y.hlc_c || x.dev - y.dev).pop();
    return top ? JSON.parse(Buffer.isBuffer(top.value) ? top.value.toString('utf8') : String(top.value)) : null;
  });
}

/** Owner A creates the vault; B (another account) opens it during grace. */
export async function ownerAndGuest(ctx, scenario, { roleA = 'pro', roleB = 'pro', password = OWNER_PASSWORD } = {}) {
  const { flows } = ctx;
  const { user: ua, devices: [a] } = await signedIn(ctx, roleA, [`${scenario}a`]);
  const { user: ub, devices: [b] } = await signedIn(ctx, roleB, [`${scenario}b`]);
  const vault = vaultIn(ctx, scenario);
  await flows.createVault(a, vault, password);
  const lineage = await lineageOf(ctx, a);
  const row = await ctx.waitFor(() => ownerRow(ctx, lineage), { timeoutMs: 10_000, label: 'owner row of the new vault' });
  ctx.checkEqual(row.owner_id, ua.id, 'the account that created the vault owns it');
  await ctx.waitFor(async () => (fs.existsSync(vault) ? ownerTagOf(vault, scratch(ctx)) : null), { timeoutMs: 30_000, label: 'the owner tag reached the shared file' });
  const res = await flows.openVault(b, vault, password);
  ctx.checkEqual(res.outcome, 'unlocked', `B opens during grace (${res.dialogs?.join(', ') ?? ''})`);
  return { ua, ub, a, b, vault, lineage };
}

export async function releaseFromSettings(ctx, device) {
  // The backdated owner_since reaches the app with its next heartbeat (release_after).
  await ctx.waitFor(async () => {
    const o = (await ctx.ui.readSyncState(device))?.ownership ?? null;
    return o?.kind === 'owner' && o.releaseAfterMs !== null && o.releaseAfterMs <= Date.now();
  }, { timeoutMs: HEARTBEAT_MS, intervalMs: 1_000, label: `${device.name}: release allowed` });
  await openSettings(device, 'sync');
  const tab = await readSyncTab(device, { reopen: false });
  ctx.check(tab.text.includes('Owner: this account.'), `owner line: ${tab.text.slice(0, 400)}`);
  await ctx.ui.clickText(device, 'Release this vault...', { exact: true, selector: `${SELECTORS.settingsRoot.hook} button` });
  await waitForDialog(device, 'Release this vault?');
  await clickInDialog(device, 'Release this vault?', 'Release');
  await waitForToast(device, 'Vault released.', { timeoutMs: 20_000 });
  await cancelSettings(device);
}
