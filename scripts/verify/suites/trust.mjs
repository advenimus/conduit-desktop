// Trusted vaults and running from the tray. The plumbing scenarios prove the harness can close the
// window to the tray and open it again, restart the app, and move the main-process clock, with every
// vault untrusted. The trust scenarios grant trust and check what stays open when the user steps away;
// the trust checks still pending wait on the changes that build them.

import fs from 'node:fs';
import path from 'node:path';
import { connectExternalAgent } from '../lib/external-agents.mjs';
import { readDeviceSettings } from '../lib/settings-file.mjs';
import { emitLockScreen, idleChecks, stubSystemIdle } from '../lib/lifecycle-flows.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { webSessionWithWindowClosed } from '../lib/web-host-scenario.mjs';
import { agentWebSessionWithWindowClosed } from '../lib/agent-web-host-scenario.mjs';
import { webPagesRunNoXslt } from '../lib/web-xslt-scenario.mjs';
import { untrustedCertificateSite } from '../lib/web-cert-scenario.mjs';
import { mainEval } from '../lib/ui.mjs';
import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { chatsRunWithWindowClosed } from '../lib/tray-chat-scenario.mjs';
import { adminBlocksTrustEnds, leavingTeamEndsTrust, teamVaultNeedsAdmin } from '../lib/team-trust-scenarios.mjs';
import { ownerKeepsVaultsWhenTeamEnds } from '../lib/team-ending-scenario.mjs';
import { endsAfter30DaysUnused, endsOnLostRights, endsOnPasswordChange, endsOnSignOut, sleepGapCounted } from '../lib/trust-ending-scenarios.mjs';
import {
  advanceClock,
  clockOffset,
  closeToTray,
  launchTrustDevice,
  mainNow,
  processAlive,
  reopenFromTray,
  restartDevice,
  sleepGap,
  trayState,
} from '../lib/trust-flows.mjs';

const PASSWORD = 'verify-trust-password-1';
const VAULT_LOCKED = 'VAULT_LOCKED';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Real time that passes between two reads of the main clock in one scenario step.
const STEP_SLACK_MS = 60_000;

async function entryListOutcome(agent) {
  const res = await agent.callToolRaw('entry_list', {});
  if (!res.isError) return { outcome: 'answered', text: res.text };
  return { outcome: res.data?.code ?? `error: ${res.text.slice(0, 200)}`, text: res.text };
}

async function closeToTrayScenario(ctx) {
  const { flows, ui } = ctx;
  const file = vaultAt(ctx, 'tr1');
  const device = await launchTrustDevice(ctx, 'tr1');
  await flows.enterLocalMode(device);
  await flows.createVault(device, file, PASSWORD);
  const entry = await flows.addEntry(device, { name: 'tr1 web server', host: '10.80.0.1' });
  const agent = await connectExternalAgent(ctx, device);
  ctx.checkEqual((await entryListOutcome(agent)).outcome, 'answered', 'the outside program reads the open vault');

  const tray = await trayState(device);
  ctx.checkEqual(tray.visible, true, 'the window is visible before closing');
  ctx.check(tray.menu.includes('Show Conduit') && tray.menu.some((label) => label.startsWith('Quit')), `the tray menu offers Show Conduit and Quit: ${JSON.stringify(tray.menu)}`);

  await closeToTray(device);
  ctx.check(processAlive(device), 'the app keeps running after its window closes');
  ctx.checkEqual((await trayState(device)).visible, false, 'the window is hidden, not destroyed');
  ctx.checkEqual(await ui.invoke(device, 'vault_is_unlocked'), false, 'an untrusted vault locks when the window closes to the tray (today\'s rule)');
  const whileClosed = await entryListOutcome(agent);
  ctx.checkEqual(whileClosed.outcome, VAULT_LOCKED, 'the app still answers the outside program with the window closed: the vault is locked');
  ctx.check(!whileClosed.text.includes(entry.name), 'the locked answer carries no vault data');
  ctx.step('closed to the tray: app running, vault locked, agent told it is locked');

  ctx.step(`reopened through the ${await reopenFromTray(device)}`);
  await flows.waitForScreen(device, 'hub');
  await flows.openVault(device, file, PASSWORD, { expect: 'unlocked' });
  const after = await entryListOutcome(agent);
  ctx.checkEqual(after.outcome, 'answered', 'after unlocking again the same outside program reads the vault');
  ctx.check(after.text.includes(entry.name), 'entry_list sees the entry again');
  await ctx.shot(device, 'reopened-from-tray');
  ctx.step('reopened from the tray: the hub asks for the vault, and unlocking it lets the agent in again');
}

async function restartScenario(ctx) {
  const { flows } = ctx;
  const file = vaultAt(ctx, 'tr2');
  const device = await ctx.launchDevice('tr2');
  ctx.checkEqual(await ctx.ui.mainEval(device, () => globalThis.__cvClock ?? null), null, 'a device launched without CV_CLOCK keeps the real Date');
  await flows.enterLocalMode(device);
  await flows.createVault(device, file, PASSWORD);
  const entry = await flows.addEntry(device, { name: 'tr2 database', host: '10.80.0.2' });

  const restarted = await restartDevice(ctx, device);
  ctx.check(restarted.pid !== device.pid && !processAlive(device), `a new app process (${device.pid} -> ${restarted.pid})`);
  ctx.checkEqual(await ctx.ui.invoke(restarted, 'vault_is_unlocked'), false, 'after a restart the vault is locked (no trust yet)');
  // Local mode is remembered for this version, so the relaunch opens on the Vault Hub.
  await flows.waitForScreen(restarted, 'hub');
  await flows.openVault(restarted, file, PASSWORD, { expect: 'unlocked' });
  const names = (await flows.listEntries(restarted)).map((e) => e.name);
  ctx.check(names.includes(entry.name), `the entry saved before the restart is there: ${JSON.stringify(names)}`);
  ctx.step('restarted: new process, vault locked, opened with its password, data kept');
}

async function moveTheClockScenario(ctx) {
  const device = await launchTrustDevice(ctx, 'tr3');
  ctx.checkEqual(await clockOffset(device), 0, 'the clock starts at real time');
  const realStart = Date.now();
  const before = await mainNow(device);
  ctx.check(Math.abs(before - realStart) < STEP_SLACK_MS, 'the main clock reads real time before it is moved');

  ctx.checkEqual(await advanceClock(device, 30 * DAY), 30 * DAY, 'moved 30 days');
  const moved = await ctx.ui.mainEval(device, () => ({ now: Date.now(), made: new Date().getTime() }));
  for (const [label, value] of Object.entries(moved)) {
    const ahead = value - Date.now();
    ctx.check(Math.abs(ahead - 30 * DAY) < STEP_SLACK_MS, `${label} in the main process is 30 days ahead (${Math.round(ahead / HOUR)} h)`);
  }

  await ctx.ui.mainEval(device, ({ powerMonitor }) => {
    globalThis.__cvPowerEvents = [];
    for (const event of ['suspend', 'resume']) powerMonitor.on(event, () => globalThis.__cvPowerEvents.push([event, Date.now()]));
  });
  ctx.checkEqual(await sleepGap(device, 8 * HOUR), 30 * DAY + 8 * HOUR, 'an 8 hour sleep moves the clock on');
  const events = await ctx.ui.mainEval(device, () => globalThis.__cvPowerEvents);
  ctx.checkEqual(events.map(([e]) => e), ['suspend', 'resume'], 'the sleep reports suspend, then resume');
  const gap = events[1][1] - events[0][1];
  ctx.check(gap >= 8 * HOUR && gap < 8 * HOUR + STEP_SLACK_MS, `resume reads 8 hours after suspend (${gap} ms)`);
  ctx.step('moved 30 days, then slept 8 hours');

  const restarted = await restartDevice(ctx, device);
  ctx.checkEqual(await clockOffset(restarted), 30 * DAY + 8 * HOUR, 'a restart keeps the moved time');
  ctx.check(Math.abs((await mainNow(restarted)) - Date.now() - (30 * DAY + 8 * HOUR)) < STEP_SLACK_MS, 'the restarted app reads the moved time');
  ctx.check(Math.abs(Date.now() - realStart) < 5 * 60_000, "the harness's own clock never moved");
  ctx.step('restarted: still 30 days and 8 hours ahead');
}

const SECTION = `[data-cv-vault-section][data-cv-vault-name="Vault"]`;
const TRUST_MARK = `${SECTION} [data-cv-vault-trust]`;
const TRUST_DIALOG = '[data-cv-trust-dialog]';
const textOf = (device, css) => device.page.evaluate((sel) => document.querySelector(sel)?.innerText ?? null, css);
const trustMark = (device) => device.page.evaluate((sel) => document.querySelector(sel)?.getAttribute('data-cv-vault-trust') ?? null, TRUST_MARK);

/** Every file under the device's data folder. */
function dataFiles(device) {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out.push(path.relative(device.dataDir, full));
    }
  };
  walk(device.dataDir);
  return out.sort();
}

function filesHolding(device, secret) {
  return dataFiles(device).filter((f) => fs.readFileSync(path.join(device.dataDir, f)).includes(secret));
}

async function typeTrustPassword(ctx, device, password) {
  await ctx.ui.typeInto(device, `${TRUST_DIALOG} input[type="password"]`, password);
  await ctx.ui.clickText(device, 'Trust this vault', { exact: true, selector: `${TRUST_DIALOG} button` });
}

/**
 * An open vault offers Not trusted. The dialog warns in plain words what agents can then do and asks
 * for the master password; a wrong one trusts nothing. The right one shows the Trusted badge and adds
 * only a non-secret record to the settings file. Trust outlives a restart (the locked vault keeps its
 * badge), and one click on the badge removes it with no password, leaving no record behind.
 */
async function grantAndRemoveScenario(ctx) {
  const { flows, ui } = ctx;
  const file = vaultAt(ctx, 'tr5');
  const device = await ctx.launchDevice('tr5');
  await flows.enterLocalMode(device);
  await flows.createVault(device, file, PASSWORD);
  const [{ id: vaultId }] = (await ui.invoke(device, 'open_vaults_list')).vaults;
  await ui.waitFor(async () => (await trustMark(device)) === 'untrusted', { label: 'the open vault marked Not trusted' });
  ctx.checkEqual(await ui.invoke(device, 'vault_trust_list'), [], 'nothing is trusted at first');
  await ctx.shot(device, 'not-trusted');

  await device.page.hover(`${SECTION} [data-cv-vault-head]`);
  await ui.clickSelector(device, `${SECTION} [data-cv-vault-trust="untrusted"] button`);
  const warning = await ui.waitFor(() => textOf(device, TRUST_DIALOG), { label: 'the trust dialog' });
  for (const line of ['Let agents use Vault?', 'without asking you to unlock it', 'even with the window closed or the screen locked', 'Anyone using this computer while Conduit runs can see its passwords', 'still asks you every time']) {
    ctx.check(warning.includes(line), `the warning says: ${line}`);
  }
  ctx.check(!/keychain|keyring|credential store/i.test(warning), 'the warning claims no protection from the system keychain');
  await ctx.shot(device, 'trust-dialog');

  const before = dataFiles(device);
  await typeTrustPassword(ctx, device, 'not-the-password');
  await ui.waitFor(async () => (await textOf(device, TRUST_DIALOG))?.includes("That password didn't work."), { label: 'the wrong password refused' });
  ctx.checkEqual(await ui.invoke(device, 'vault_trust_list'), [], 'a wrong password trusts nothing');

  await typeTrustPassword(ctx, device, PASSWORD);
  await ui.waitFor(async () => !(await ui.exists(device, TRUST_DIALOG)) && (await trustMark(device)) === 'trusted', { label: 'the Trusted badge' });
  const trusted = await ui.invoke(device, 'vault_trust_list');
  ctx.checkEqual(trusted.map((r) => [r.vaultId, r.kind, r.path]), [[vaultId, 'personal', file]], 'the vault is trusted on this computer');
  ctx.checkEqual(Object.keys(readDeviceSettings(device).trusted_vaults[0]).sort(), ['accountId', 'grantedAt', 'kind', 'path', 'usedAt', 'vaultId'], 'the settings record holds only the vault id, kind, file, account and times');
  const added = dataFiles(device).filter((f) => !before.includes(f));
  ctx.checkEqual(added, [], 'granting trust adds no file to the data folder');
  ctx.checkEqual(filesHolding(device, PASSWORD), [], 'no file in the data folder holds the master password');
  await ctx.shot(device, 'trusted-badge');
  ctx.step('granted with the master password after the warning; the badge shows; nothing secret on disk');

  const restarted = await restartDevice(ctx, device);
  await flows.waitForScreen(restarted, 'hub');
  ctx.checkEqual((await ui.invoke(restarted, 'vault_trust_list')).map((r) => r.vaultId), [vaultId], 'trust outlives a restart');
  await flows.openVault(restarted, file, PASSWORD, { expect: 'unlocked' });
  await ui.waitFor(async () => (await trustMark(restarted)) === 'trusted', { label: 'the badge after the restart' });

  await ui.clickSelector(restarted, `${TRUST_MARK} button`);
  await ui.waitFor(async () => (await trustMark(restarted)) === 'untrusted', { label: 'Not trusted again after one click' });
  ctx.checkEqual(await ui.invoke(restarted, 'vault_trust_list'), [], 'one click removed trust');
  ctx.checkEqual(readDeviceSettings(restarted).trusted_vaults, [], 'no trust record is left in the settings file');
  ctx.checkEqual(await ui.invoke(restarted, 'vault_is_unlocked', { filePath: file }), true, 'removing trust leaves the vault as it was: open');
  await ctx.shot(restarted, 'trust-removed');
  ctx.step('trust kept across a restart, then removed with one click and no password');
}

const START_UNLOCK = '[data-cv-start-unlock]';
const startUnlockRow = (name) => `${START_UNLOCK} [data-cv-start-unlock-vault="${name}"]`;
const touchIdPrompts = (device) => mainEval(device, () => globalThis.__cvTouchId?.prompts.length ?? null, undefined, { label: 'count Touch ID prompts' });

/** A vault created, given Touch ID if asked, trusted with its password, then locked. Returns its id. */
async function trustedVaultAt(ctx, device, file, password, { touchId = false, trust = true } = {}) {
  const { flows, ui } = ctx;
  await flows.createVault(device, file, password);
  const { vaults } = await ui.invoke(device, 'open_vaults_list');
  const vaultId = vaults.find((v) => v.path === file).id;
  if (touchId) await ui.invoke(device, 'biometric_enable', { vaultId });
  if (trust) await ui.invoke(device, 'vault_trust_grant', { vaultId, password });
  await flows.lockVault(device);
  return vaultId;
}

const unlockedAt = (ctx, device, file) => ctx.ui.invoke(device, 'vault_is_unlocked', { filePath: file });

/**
 * After a restart one prompt lists the trusted vaults, and no untrusted one. One Touch ID opens every
 * trusted vault set up for it, each from its own entry; the one without Touch ID asks for its password.
 * At the next start, skipping opens nothing: an agent is told the vaults are locked, and the prompt
 * does not come back in that run. Touch ID answers through the launcher's switch, never the OS.
 */
async function startUnlockAfterRestart(ctx) {
  const { ui } = ctx;
  const dir = path.dirname(vaultAt(ctx, 'tr8'));
  const [home, work, old, notes] = ['Home', 'Work', 'Old servers', 'Notes'].map((n) => path.join(dir, `${n}.conduit`));
  const pw = (name) => `verify-trust-${name.toLowerCase().replace(' ', '-')}-1`;
  const env = { CV_FAKE_TOUCH_ID: 'success' };
  const device = await ctx.launchDevice('tr8', { env });
  await ctx.flows.enterLocalMode(device);
  await trustedVaultAt(ctx, device, home, pw('Home'), { touchId: true });
  await trustedVaultAt(ctx, device, work, pw('Work'), { touchId: true });
  await trustedVaultAt(ctx, device, old, pw('Old servers'));
  await trustedVaultAt(ctx, device, notes, pw('Notes'), { trust: false });
  ctx.checkEqual((await ui.invoke(device, 'vault_trust_list')).map((r) => r.path), [home, work, old], 'Home, Work and Old servers are trusted; Notes is not');
  ctx.step('three trusted vaults (two with Touch ID) and one untrusted, all locked');

  const r1 = await restartDevice(ctx, device, { env });
  await ui.waitFor(() => ui.exists(r1, START_UNLOCK), { timeoutMs: 60_000, label: 'the start unlock prompt' });
  const rows = await r1.page.evaluate((sel) => [...document.querySelectorAll(`${sel} [data-cv-start-unlock-vault]`)].map((e) => [e.getAttribute('data-cv-start-unlock-vault'), e.innerText]), START_UNLOCK);
  ctx.checkEqual(rows.map(([n]) => n), ['Home', 'Work', 'Old servers'], 'one prompt lists the trusted vaults, and not Notes');
  ctx.check(rows[0][1].includes('Touch ID') && rows[1][1].includes('Touch ID') && rows[2][1].includes('Password'), `Home and Work unlock with Touch ID, Old servers with its password: ${JSON.stringify(rows)}`);
  ctx.checkEqual(await touchIdPrompts(r1), 0, 'nothing asked Touch ID before the click');
  await ctx.shot(r1, 'start-unlock-prompt');

  await ui.clickText(r1, 'Unlock with Touch ID', { exact: true, selector: `${START_UNLOCK} button` });
  await ui.waitFor(async () => (await unlockedAt(ctx, r1, home)) && (await unlockedAt(ctx, r1, work)), { label: 'Home and Work open' });
  ctx.checkEqual(await touchIdPrompts(r1), 1, 'one Touch ID opened both');
  ctx.checkEqual(await unlockedAt(ctx, r1, old), false, 'Old servers, with no Touch ID, still waits for its password');
  await ui.waitFor(async () => (await r1.page.evaluate((sel) => document.querySelector(sel)?.innerText ?? '', startUnlockRow('Home'))).includes('Open'), { label: 'Home marked open' });
  await ctx.shot(r1, 'after-touch-id');

  await ui.typeInto(r1, `${startUnlockRow('Old servers')} input[type="password"]`, pw('Old servers'));
  await ui.clickText(r1, 'Unlock Old servers', { exact: true, selector: `${START_UNLOCK} button` });
  await ui.waitFor(async () => !(await ui.exists(r1, START_UNLOCK)), { label: 'the prompt closes once all are open' });
  ctx.checkEqual(await unlockedAt(ctx, r1, old), true, 'Old servers opened with its password');
  ctx.checkEqual(await unlockedAt(ctx, r1, notes), false, 'Notes, not trusted, stays locked');
  ctx.checkEqual(await touchIdPrompts(r1), 1, 'still one Touch ID in all');
  ctx.step('restart: one prompt, one Touch ID opened Home and Work, Old servers opened with its password');

  await closeToTray(r1);
  for (const file of [home, work, old]) ctx.checkEqual(await unlockedAt(ctx, r1, file), true, `${path.basename(file)} stays open with the window closed`);
  await reopenFromTray(r1);
  await ctx.flows.waitForScreen(r1, 'main');
  ctx.checkEqual(await ui.exists(r1, START_UNLOCK), false, 'reopening the window does not ask again');
  ctx.checkEqual(await ui.invoke(r1, 'start_unlock_begin'), null, 'the prompt is spent for this run');
  ctx.checkEqual(await touchIdPrompts(r1), 1, 'reopening asked no Touch ID');
  ctx.step('closed to the tray and reopened: the vaults it opened stayed open and nothing asked again');

  const r2 = await restartDevice(ctx, r1, { env });
  const agent = await connectExternalAgent(ctx, r2);
  await ui.waitFor(() => ui.exists(r2, START_UNLOCK), { timeoutMs: 60_000, label: 'the prompt at the next start' });
  await ui.clickText(r2, 'Not now', { exact: true, selector: `${START_UNLOCK} button` });
  await ui.waitFor(async () => !(await ui.exists(r2, START_UNLOCK)), { label: 'the prompt closes on Not now' });
  for (const file of [home, work, old]) ctx.checkEqual(await unlockedAt(ctx, r2, file), false, `${path.basename(file)} stays locked after skipping`);
  ctx.checkEqual((await entryListOutcome(agent)).outcome, VAULT_LOCKED, 'an agent is told the vaults are locked, so its chat waits');
  ctx.checkEqual(await touchIdPrompts(r2), 0, 'skipping asked no Touch ID');
  ctx.checkEqual(await ui.invoke(r2, 'start_unlock_begin'), null, 'the prompt does not come back in this run');
  await ctx.shot(r2, 'skipped');
  ctx.step('next start: Not now opens nothing and the agent waits on locked vaults');
}

const sectionOf = (device, vaultId) =>
  device.page.evaluate((id) => {
    const el = document.querySelector(`[data-cv-vault-section][data-vault-id="${id}"]`);
    return el ? { state: el.getAttribute('data-cv-vault-state'), trust: el.querySelector('[data-cv-vault-trust]')?.getAttribute('data-cv-vault-trust') ?? null } : null;
  }, vaultId);

/**
 * Two personal vaults open on one device, the first trusted, each with one entry, and an outside
 * program connected. Returns the ids, files and entries of both.
 */
async function trustedAndUntrusted(ctx, name, launchOpts = {}) {
  const { flows, ui } = ctx;
  const keptFile = vaultAt(ctx, name);
  const lockedFile = path.join(path.dirname(keptFile), 'Other.conduit');
  const device = await launchTrustDevice(ctx, name, launchOpts);
  await flows.enterLocalMode(device);
  await flows.createVault(device, keptFile, PASSWORD);
  const keptEntry = await flows.addEntry(device, { name: `${name} trusted server`, host: '10.81.0.1' });
  await ui.invoke(device, 'vault_create', { filePath: lockedFile, masterPassword: PASSWORD });
  const lockedEntry = await flows.addEntry(device, { name: `${name} untrusted server`, host: '10.81.0.2' });
  const report = await ui.invoke(device, 'open_vaults_list');
  const idOf = (file) => report.vaults.find((v) => v.path === file)?.id;
  const kept = { id: idOf(keptFile), file: keptFile, entry: keptEntry };
  const locked = { id: idOf(lockedFile), file: lockedFile, entry: lockedEntry };
  ctx.check(!!kept.id && !!locked.id && kept.id !== locked.id, `both vaults are open: ${JSON.stringify(report.vaults.map((v) => v.path))}`);
  await ui.invoke(device, 'vault_trust_grant', { vaultId: kept.id, password: PASSWORD });
  ctx.checkEqual((await ui.invoke(device, 'vault_trust_list')).map((r) => r.vaultId), [kept.id], 'only the first vault is trusted');
  const agent = await connectExternalAgent(ctx, device);
  for (const v of [kept, locked]) {
    const res = await agent.callToolRaw('entry_list', { vault: v.id });
    ctx.check(!res.isError && res.text.includes(v.entry.name), `the outside program reads ${path.basename(v.file)} while both are open`);
  }
  ctx.step('two vaults open, the first trusted; the outside program reads both');
  return { device, agent, kept, locked };
}

/** The trusted vault answers the outside program; the untrusted one is refused with none of its data. */
async function checkKeptAndLocked(ctx, { device, agent, kept, locked }, when) {
  const { ui } = ctx;
  const open = (await ui.invoke(device, 'open_vaults_list')).vaults.map((v) => v.id);
  ctx.checkEqual(open, [kept.id], `${when}: only the trusted vault is still open`);
  ctx.checkEqual(await ui.invoke(device, 'vault_is_unlocked', { filePath: kept.file }), true, `${when}: the trusted vault stays unlocked`);
  ctx.checkEqual(await ui.invoke(device, 'vault_is_unlocked', { filePath: locked.file }), false, `${when}: the untrusted vault locked`);
  const read = await agent.callToolRaw('entry_list', { vault: kept.id });
  ctx.check(!read.isError && read.text.includes(kept.entry.name), `${when}: the outside program still reads the trusted vault: ${read.text.slice(0, 200)}`);
  const refused = await agent.callToolRaw('entry_list', { vault: locked.id });
  ctx.checkEqual(refused.data?.code ?? (refused.isError ? 'error' : 'answered'), 'VAULT_NOT_OPEN', `${when}: the untrusted vault is refused as not open`);
  ctx.check(!refused.text.includes(locked.entry.name), `${when}: the refusal carries no data of the untrusted vault`);
}

/**
 * Closing the window keeps the trusted vault open for agents and locks the untrusted one. Opening
 * the window again from the tray needs no unlock: the trusted vault is still open with its badge,
 * and the untrusted one is gone from the window.
 */
async function closeToTrayKeepsTrustedOpen(ctx) {
  const { flows } = ctx;
  const world = await trustedAndUntrusted(ctx, 'tr6');
  const { device, kept, locked } = world;
  await closeToTray(device);
  ctx.check(processAlive(device), 'the app keeps running after its window closes');
  ctx.checkEqual((await trayState(device)).visible, false, 'the window is hidden');
  await checkKeptAndLocked(ctx, world, 'window closed');
  ctx.step('closed to the tray: the trusted vault stayed open for the agent, the untrusted one locked');

  ctx.step(`reopened through the ${await reopenFromTray(device)}`);
  await flows.waitForScreen(device, 'main');
  const section = await ctx.ui.waitFor(async () => {
    const s = await sectionOf(device, kept.id);
    return s?.state === 'open' ? s : null;
  }, { label: 'the trusted vault shown open' });
  ctx.checkEqual(section.trust, 'trusted', 'the trusted vault shows its Trusted badge');
  ctx.check((await sectionOf(device, locked.id))?.state !== 'open', 'the untrusted vault is not shown open');
  ctx.checkEqual((await flows.listEntries(device)).map((e) => e.name), [kept.entry.name], "the window lists the trusted vault's entry with no unlock");
  await checkKeptAndLocked(ctx, world, 'window open again');
  await ctx.shot(device, 'reopened-trusted-open');
  ctx.step('reopened from the tray: the trusted vault is open with its badge and no unlock was asked');
}

const IDLE_MINUTES = 5;
const IDLE_CHECK_WINDOW_MS = 40_000;
const LOCK_LOG_MS = 10_000;

// A vault reads as locked as soon as its key is gone; the main log names the trigger only once the
// whole lock, final publish included, has finished.
const autoLockLogged = (ctx, device, trigger, label) =>
  ctx.waitFor(() => fs.readFileSync(device.mainLog, 'utf8').includes(`vault locked automatically { trigger: '${trigger}' }`), { timeoutMs: LOCK_LOG_MS, label });

/**
 * With the idle lock on, locking the screen locks the untrusted vault and keeps the trusted one
 * open; with the untrusted vault opened again, idle time past the limit locks it and keeps the trusted one.
 */
async function screenLockKeepsTrustedOpen(ctx) {
  const world = await trustedAndUntrusted(ctx, 'tr7', { settings: { vault_idle_lock_minutes: IDLE_MINUTES } });
  const { device } = world;
  await emitLockScreen(device);
  await ctx.waitFor(async () => !(await ctx.ui.invoke(device, 'vault_is_unlocked', { filePath: world.locked.file })), { timeoutMs: 10_000, label: 'the untrusted vault locked by the screen lock' });
  await checkKeptAndLocked(ctx, world, 'screen locked');
  await autoLockLogged(ctx, device, 'lock-screen', 'the main log naming the screen lock');
  ctx.step('the screen lock locked the untrusted vault and kept the trusted one open');

  await ctx.ui.invoke(device, 'vault_unlock', { filePath: world.locked.file, masterPassword: PASSWORD });
  ctx.checkEqual(await ctx.ui.invoke(device, 'vault_is_unlocked', { filePath: world.locked.file }), true, 'the untrusted vault is open again');
  const checksBefore = await stubSystemIdle(device, IDLE_MINUTES * 60 + 60);
  await ctx.waitFor(async () => (await idleChecks(device)) > checksBefore && !(await ctx.ui.invoke(device, 'vault_is_unlocked', { filePath: world.locked.file })), { timeoutMs: IDLE_CHECK_WINDOW_MS, intervalMs: 500, label: 'the idle lock past the limit' });
  await checkKeptAndLocked(ctx, world, 'idle past the limit');
  await autoLockLogged(ctx, device, 'idle', 'the main log naming the idle lock');
  ctx.step('idle past the limit locked the untrusted vault again and kept the trusted one open');
}

export default {
  id: 'trust',
  title: 'Trusted vaults and running from the tray',
  scenarios: [
    { id: 'close-to-tray', title: 'Closing the window to the tray keeps the app running and locks an untrusted vault; the tray menu opens the window again', needsBackend: false, run: closeToTrayScenario },
    { id: 'restart', title: 'Quitting and starting the app again gives a new process that keeps its data, with the vault locked', needsBackend: false, run: restartScenario },
    { id: 'move-the-clock', title: "The main process's clock moves forward, a sleep gap reports suspend and resume, and a restart keeps the moved time", needsBackend: false, run: moveTheClockScenario },
    { id: 'grant-and-remove', title: 'Trust is granted with the master password after a warning, shows its badge, and is removed with one click', needsBackend: false, run: grantAndRemoveScenario },
    { id: 'team-vault-needs-admin', title: 'A team vault can be trusted only when a team admin allows it', run: teamVaultNeedsAdmin },
    { id: 'start-unlock-after-restart', title: 'After a restart one prompt lists the trusted vaults; Touch ID opens those set up for it, the rest ask for their password, skipping leaves chats waiting', needsBackend: false, run: startUnlockAfterRestart },
    { id: 'ends-on-sign-out', title: 'Signing out ends trust for every vault on this computer', run: endsOnSignOut },
    { id: 'ends-on-password-change', title: "Changing a vault's master password ends its trust on every computer", run: endsOnPasswordChange },
    { id: 'ends-on-lost-rights', title: 'Releasing a vault, or a vault that belongs to another account, ends trust', run: endsOnLostRights },
    { id: 'ends-on-leaving-team', title: 'Leaving the team, or being removed from it, ends trust on its vaults', run: leavingTeamEndsTrust },
    { id: 'owner-keeps-vaults-when-team-ends', title: 'When a team ends its owner keeps the shared vaults they were in and can change them, everybody else loses them, and a new plan changes nothing about that', run: ownerKeepsVaultsWhenTeamEnds },
    { id: 'ends-after-30-days-unused', title: 'Trust ends after 30 days with no agent use, and not after 29; an agent use starts the 30 days again', needsBackend: false, run: endsAfter30DaysUnused },
    { id: 'sleep-gap-counted', title: 'Time the computer slept counts toward the 30 days', needsBackend: false, run: sleepGapCounted },
    { id: 'close-to-tray-keeps-trusted-open', title: 'Closing the window keeps a trusted vault open for agents and locks an untrusted one; the window reopens with no unlock', needsBackend: false, run: closeToTrayKeepsTrustedOpen },
    { id: 'screen-lock-keeps-trusted-open', title: 'Locking the screen keeps a trusted vault open and locks an untrusted one when that is turned on, and idle time does the same', needsBackend: false, run: screenLockKeepsTrustedOpen },
    // Chat scenarios wrap their run in onProviderStandIns (lib/chat-guard.mjs).
    { id: 'chats-run-with-window-closed', title: 'Chats keep running with the window closed, and the tray shows what waits', needsBackend: false, run: onProviderStandIns(chatsRunWithWindowClosed) },
    { id: 'admin-blocks-trust-ends', title: "A team admin blocking agent trust ends trust on that team's vaults", run: adminBlocksTrustEnds },
    { id: 'web-session-window-closed', title: 'A web page keeps running and is read and screenshotted with the window closed to the tray; reopening shows the same page live', needsBackend: false, run: webSessionWithWindowClosed },
    { id: 'agent-web-session-window-closed', title: 'An agent reads and screenshots a web session of a trusted vault with the window closed to the tray', needsBackend: false, run: agentWebSessionWithWindowClosed },
    { id: 'web-pages-run-no-xslt', title: 'No web page or cross-site frame runs XSLT, from a script, a stylesheet instruction or a public alert document', needsBackend: false, run: webPagesRunNoXslt },
    { id: 'untrusted-certificate-site', title: 'A site with an untrusted certificate shows the warning, loads once accepted, and never takes the app down', needsBackend: false, run: untrustedCertificateSite },
  ],
};
