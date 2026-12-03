// Trusted vaults and running from the tray. The plumbing scenarios prove the harness can close the
// window to the tray and open it again, restart the app, and move the main-process clock; each runs
// against today's rules, where every vault is untrusted. The trust checks are pending until the
// changes that build trust replace them with runs.

import { connectExternalAgent } from '../lib/external-agents.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { webSessionWithWindowClosed } from '../lib/web-host-scenario.mjs';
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
  ctx.check(tray.menu.includes('Show Conduit') && tray.menu.includes('Quit'), `the tray menu offers Show Conduit and Quit: ${JSON.stringify(tray.menu)}`);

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

export default {
  id: 'trust',
  title: 'Trusted vaults and running from the tray',
  scenarios: [
    { id: 'close-to-tray', title: 'Closing the window to the tray keeps the app running and locks an untrusted vault; the tray menu opens the window again', needsBackend: false, run: closeToTrayScenario },
    { id: 'restart', title: 'Quitting and starting the app again gives a new process that keeps its data, with the vault locked', needsBackend: false, run: restartScenario },
    { id: 'move-the-clock', title: "The main process's clock moves forward, a sleep gap reports suspend and resume, and a restart keeps the moved time", needsBackend: false, run: moveTheClockScenario },
    { id: 'grant-and-remove', title: 'Trust is granted with the master password after a warning, shows its badge, and is removed with one click', pending: 'needs granting and removing trust: "Trust this vault", the warning and the trust badge' },
    { id: 'team-vault-needs-admin', title: 'A team vault can be trusted only when a team admin allows it', pending: 'needs the team admin policy for agent trust' },
    { id: 'start-unlock-after-restart', title: 'After a restart one prompt lists the trusted vaults; Touch ID opens those set up for it, the rest ask for their password, skipping leaves chats waiting', pending: 'needs the start unlock prompt for trusted vaults' },
    { id: 'ends-on-sign-out', title: 'Signing out ends trust for every vault on this computer', pending: 'needs trust and its sign-out trigger' },
    { id: 'ends-on-password-change', title: "Changing a vault's master password ends its trust on every computer", pending: 'needs trust and its master password change trigger' },
    { id: 'ends-on-lost-rights', title: 'Leaving the team, or a vault that belongs to another account, ends trust', pending: 'needs trust and its lost rights trigger' },
    { id: 'ends-after-30-days-unused', title: 'Trust ends after 30 days with no agent use, and not after 29', pending: 'needs trust and its 30 days unused trigger (move the clock with advanceClock)' },
    { id: 'sleep-gap-counted', title: 'Time the computer slept counts toward the 30 days', pending: 'needs trust and its 30 days unused trigger (move the clock with sleepGap)' },
    { id: 'close-to-tray-keeps-trusted-open', title: 'Closing the window keeps a trusted vault open for agents and locks an untrusted one; the window reopens with no unlock', pending: 'needs the lock rules for trusted vaults' },
    { id: 'screen-lock-keeps-trusted-open', title: 'Locking the screen keeps a trusted vault open and locks an untrusted one when that is turned on', pending: 'needs the lock rules for trusted vaults' },
    { id: 'chats-run-with-window-closed', title: 'Chats keep running with the window closed, and the tray shows what waits', pending: 'needs chats and running from the tray' },
    { id: 'admin-blocks-trust-ends', title: "A team admin blocking agent trust ends trust on that team's vaults", pending: 'needs the team admin policy for agent trust' },
    { id: 'web-session-window-closed', title: 'A web page keeps running and is read and screenshotted with the window closed to the tray; reopening shows the same page live', needsBackend: false, run: webSessionWithWindowClosed },
    { id: 'agent-web-session-window-closed', title: 'An agent reads and screenshots a web session of a trusted vault with the window closed to the tray', pending: 'needs the lock rules for trusted vaults: today closing the window locks every vault, and external agents need an open vault' },
  ],
};
