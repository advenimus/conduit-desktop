// The trust suite's trust-ending scenarios: trust turns off by itself, and must be granted again, on
// sign-out, a master password change (on this computer and learned on another), a vault that
// belongs to another account or was released, and 30 days with no agent use, sleep included.

import { connectExternalAgent } from './external-agents.mjs';
import { readDeviceSettings } from './settings-file.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { changeMasterPassword } from './settings-flows.mjs';
import { waitForPrompt } from './sync-dialogs.mjs';
import { waitForDisplaced, waitForEntry } from './sync-flows.mjs';
import { advanceClock, launchTrustDevice, sleepGap } from './trust-flows.mjs';
import { backdateOwnerSince, endGrace, lineageOf, OWNER_PASSWORD, ownerAndGuest, releaseFromSettings, signedIn } from './ownership-flows.mjs';

const PASSWORD = 'verify-trust-password-1';
const NEW_PASSWORD = 'verify-trust-password-2';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const CONVERGE_MS = 30_000;
const DISPLACED_MS = 45_000;
const BADGE = (name) => `[data-cv-vault-section][data-cv-vault-name="${name}"] [data-cv-vault-trust]`;

const trustedIds = async (ctx, device) => (await ctx.ui.invoke(device, 'vault_trust_list')).map((r) => r.vaultId);
const storedIds = (device) => readDeviceSettings(device).trusted_vaults.map((r) => r.vaultId);
const badgeOf = (device, name) => device.page.evaluate((sel) => document.querySelector(sel)?.getAttribute('data-cv-vault-trust') ?? null, BADGE(name));

async function vaultIdAt(ctx, device, file) {
  const open = await ctx.waitFor(async () => (await ctx.ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === file) ?? null, { timeoutMs: 20_000, label: `${device.name}: ${file} open` });
  return open.id;
}

async function grant(ctx, device, vaultId, password) {
  await ctx.ui.invoke(device, 'vault_trust_grant', { vaultId, password });
  ctx.check((await trustedIds(ctx, device)).includes(vaultId), `${device.name}: the vault is trusted`);
}

/** Waits until the device's settings file holds exactly `ids` as trusted, with no one asking for the list. */
function waitStored(ctx, device, ids, label) {
  return ctx.waitFor(async () => (JSON.stringify(storedIds(device)) === JSON.stringify(ids) ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 500, label: `${device.name}: ${label}` });
}

/** Signing out ends trust for every vault on this computer; each record named the account that granted it. */
export async function endsOnSignOut(ctx) {
  const { flows } = ctx;
  const { user, devices: [device] } = await signedIn(ctx, 'pro', ['tr20']);
  const home = vaultAt(ctx, 'tr20', 'home');
  const work = vaultAt(ctx, 'tr20', 'work');
  const ids = [];
  for (const file of [home, work]) {
    // The hub creates a vault only while none is open; trust outlives the lock in between.
    if (ids.length > 0) await flows.lockVault(device);
    await flows.createVault(device, file, PASSWORD);
    ids.push(await vaultIdAt(ctx, device, file));
    await grant(ctx, device, ids.at(-1), PASSWORD);
  }
  ctx.checkEqual(await trustedIds(ctx, device), ids, 'both vaults are trusted, the locked one too');
  const accounts = readDeviceSettings(device).trusted_vaults.map((r) => r.accountId);
  ctx.check(accounts.length === 2 && accounts.every((a) => a === user.id), `each record names the signed-in account (${JSON.stringify(accounts)})`);
  ctx.step('two vaults trusted while signed in');

  await flows.signOut(device);
  ctx.checkEqual(storedIds(device), [], 'signing out removed every trust record from the settings file');
  ctx.checkEqual(await trustedIds(ctx, device), [], 'no vault is trusted after sign-out');
  ctx.step('signed out: trust ended for both vaults');
}

/** A change on this computer ends that vault's trust at once; another computer ends it as soon as it learns of the change. */
export async function endsOnPasswordChange(ctx) {
  const { flows } = ctx;
  const { devices: [a, b] } = await signedIn(ctx, 'pro', ['tr21a', 'tr21b']);
  const vault = vaultAt(ctx, 'tr21');
  await flows.createVault(a, vault, PASSWORD);
  const entry = await flows.addEntry(a, { name: 'tr21 server', host: '10.82.0.1' });
  await flows.openVault(b, vault, PASSWORD, { expect: 'unlocked' });
  await waitForEntry(b, entry.id, (x) => x !== null, { timeoutMs: CONVERGE_MS, label: entry.name });
  const id = await lineageOf(ctx, a);
  await grant(ctx, a, id, PASSWORD);
  await grant(ctx, b, id, PASSWORD);
  ctx.step('A and B both trust the shared vault');

  const res = await changeMasterPassword(a, PASSWORD, NEW_PASSWORD);
  ctx.checkEqual(res, { ok: true }, 'A changed the master password');
  ctx.checkEqual(storedIds(a), [], 'A: the change ended trust on this computer at once');
  ctx.checkEqual(await ctx.ui.invoke(a, 'vault_is_unlocked', { filePath: vault }), true, 'A: the vault stays open while the window shows');

  await waitForPrompt(b, 'epoch-newer', { timeoutMs: CONVERGE_MS });
  await waitStored(ctx, b, [], 'trust ended once B learned of the change');
  ctx.checkEqual(await trustedIds(ctx, b), [], 'B: the vault is no longer trusted');
  await ctx.shot(b, 'password-changed-elsewhere');
  ctx.step('B learned of the change through sync and its trust ended with no one asking');
}

/** Releasing a vault, or another account's vault whose grace ended, ends trust. */
export async function endsOnLostRights(ctx) {
  const { flows } = ctx;
  const { devices: [owner] } = await signedIn(ctx, 'pro', ['tr22']);
  const released = vaultAt(ctx, 'tr22');
  await flows.createVault(owner, released, PASSWORD);
  const id = await lineageOf(ctx, owner);
  await grant(ctx, owner, id, PASSWORD);
  await backdateOwnerSince(ctx, id, 8);
  await releaseFromSettings(ctx, owner);
  await waitStored(ctx, owner, [], 'releasing the vault ended its trust');
  ctx.step('the owner released the vault: its trust ended');

  const { ua, ub, b, lineage } = await ownerAndGuest(ctx, 'tr23');
  await grant(ctx, b, lineage, OWNER_PASSWORD);
  ctx.step("B trusts another account's vault during grace");
  await endGrace(ctx, lineage, ua, ub);
  await waitForDisplaced(b, { timeoutMs: DISPLACED_MS });
  await waitStored(ctx, b, [], "trust ended when B's grace ended");
  ctx.checkEqual(await trustedIds(ctx, b), [], 'B: the vault of another account is no longer trusted');
  ctx.step('the vault belongs to another account: its trust ended');
}

/** 29 days unused keep trust; an agent's use starts the 30 days again; 30 days unused end it. */
export async function endsAfter30DaysUnused(ctx) {
  const { flows } = ctx;
  const device = await launchTrustDevice(ctx, 'tr24');
  await flows.enterLocalMode(device);
  const file = vaultAt(ctx, 'tr24');
  await flows.createVault(device, file, PASSWORD);
  await flows.addEntry(device, { name: 'tr24 server', host: '10.85.0.1' });
  const id = await vaultIdAt(ctx, device, file);
  await grant(ctx, device, id, PASSWORD);
  const agent = await connectExternalAgent(ctx, device);

  await advanceClock(device, 29 * DAY);
  ctx.checkEqual(await trustedIds(ctx, device), [id], 'after 29 days unused the vault is still trusted');
  const read = await agent.callToolRaw('entry_list', {});
  ctx.check(!read.isError, 'an agent reads the trusted vault on day 29');
  ctx.check(readDeviceSettings(device).trusted_vaults[0]?.usedAt !== null, 'the agent use is recorded, with no secret');

  await advanceClock(device, 29 * DAY);
  ctx.checkEqual(await trustedIds(ctx, device), [id], '29 days after the agent use (58 after the grant) it is still trusted');
  await advanceClock(device, DAY);
  ctx.checkEqual(await trustedIds(ctx, device), [], '30 days after the last agent use trust has ended');
  ctx.checkEqual(storedIds(device), [], 'the trust record is gone from the settings file');
  await ctx.ui.waitFor(async () => (await badgeOf(device, 'Vault')) === 'untrusted', { label: 'the vault shows Not trusted again' });
  ctx.checkEqual(await ctx.ui.invoke(device, 'vault_is_unlocked', { filePath: file }), true, 'the vault stays open while the window shows');
  await ctx.shot(device, 'trust-ended-unused');
}

/** A sleep counts toward the 30 days: waking after a long sleep ends trust with no one asking; a short one keeps it. */
export async function sleepGapCounted(ctx) {
  const { flows } = ctx;
  const device = await launchTrustDevice(ctx, 'tr25');
  await flows.enterLocalMode(device);
  const file = vaultAt(ctx, 'tr25');
  await flows.createVault(device, file, PASSWORD);
  const id = await vaultIdAt(ctx, device, file);
  await grant(ctx, device, id, PASSWORD);

  await sleepGap(device, 8 * HOUR);
  await ctx.sleep(1_000);
  ctx.checkEqual(storedIds(device), [id], 'an 8 hour sleep keeps trust');
  await sleepGap(device, 30 * DAY);
  await waitStored(ctx, device, [], 'waking after 30 days asleep ended trust');
  await ctx.ui.waitFor(async () => (await badgeOf(device, 'Vault')) === 'untrusted', { label: 'the vault shows Not trusted again' });
  ctx.step('the 30 days counted the time the computer slept');
}
