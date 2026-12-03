// Missed runs of scheduled chats: a sleep, the app being off or a vault left locked lets several run
// times pass, and the scheduled chat then runs once, late, with a note in the run and in the chat
// list. A run that waits for a vault to be unlocked tells the user.

import { vaultAt } from './scenario-helpers.mjs';
import { launchScheduledDevice } from './scheduled-flows.mjs';
import { dueInTwoHours, runs, savedEvents, setup, waitForRuns } from './scheduled-run-scenarios.mjs';
import { clockOffset, closeToTray, mainNow, notifications, sleepGap, trayState } from './trust-flows.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIST = '[data-cv-chat-list]';
const CHAT = '[data-cv-chat]';
const LATE_NOTE = /^Ran late\. This run was due .+\. Missed run times run once, not once each\.$/;

/** The run's saved events once it replied. */
function repliedRun(ctx, device, chatId) {
  return ctx.ui.waitFor(async () => {
    const events = await savedEvents(ctx, device, chatId);
    return events.some((e) => e.type === 'turn_ended') ? events : null;
  }, { label: `${device.name}: the run replied` });
}

/** Quits the app and starts it again `aheadMs` later on its moved clock: the app was off that long. */
async function offFor(ctx, device, standIns, aheadMs) {
  const moved = await clockOffset(device);
  const status = await ctx.quitDevice(device);
  if (status !== 'quit') throw new Error(`${device.name}: the app did not quit normally (${status})`);
  return ctx.launchDevice(device.name, { env: { ...standIns.env, CV_CLOCK: String(moved + aheadMs) } });
}

/**
 * The computer sleeps through three run times of a daily scheduled chat. On waking one run starts, for
 * the newest run time, marked late: its chat shows a "Ran late" note and the chat list notes it too. An
 * hour later nothing else ran.
 */
export async function catchUpOnceAfterSleep(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await launchScheduledDevice(ctx, 'sc10', standIns, { password: 'verify-scheduled-password-10' });
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when));
  await sleepGap(device, when.due - (await mainNow(device)) + 2 * DAY + 30 * MINUTE);
  const [run] = await waitForRuns(ctx, device, 1, 'one run after the sleep');
  const started = (await repliedRun(ctx, device, run.chatId)).find((e) => e.type === 'scheduled_run');
  ctx.checkEqual([started?.schedule_id, started?.due, started?.late], [scheduled.id, when.due + 2 * DAY, true], 'one run started, for the newest of the three missed run times, marked late');
  ctx.checkEqual(run.ranLate, true, 'the chat list says the run ran late');
  ctx.step('slept through three run times: exactly one run started, late, for the newest');

  await ctx.ui.waitFor(async () => (await device.page.$(`${LIST} [data-cv-chat-entry="${run.chatId}"] [data-cv-chat-ran-late]`)) !== null, { label: 'the late note in the chat list' });
  await ctx.ui.clickSelector(device, `${LIST} [data-cv-chat-row="${run.chatId}"]`);
  const note = await ctx.ui.waitFor(async () => {
    const text = await device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-note]`)?.textContent?.trim() ?? null, CHAT);
    return text || null;
  }, { label: 'the late note in the run' });
  ctx.check(LATE_NOTE.test(note), `the run says it ran late: ${note}`);
  await ctx.shot(device, 'late-run');
  ctx.step('the run and its row in the chat list say it ran late');

  await sleepGap(device, HOUR);
  await ctx.ui.invoke(device, 'scheduled_list');
  ctx.checkEqual((await runs(ctx, device)).length, 1, 'an hour later still one run');
  const [after] = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
  ctx.checkEqual([after.nextRunAt, after.waiting], [when.due + 3 * DAY, null], 'the next run is the next day, and nothing waits');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('an hour later: still one run, and the next is tomorrow');
}

/**
 * The app is off through three run times. Once it runs again and its vault is opened, one run starts,
 * for the newest run time, marked late.
 */
export async function catchUpOnceAfterRestart(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const password = 'verify-scheduled-password-11';
  const device = await launchScheduledDevice(ctx, 'sc11', standIns, { password });
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when));
  const back = await offFor(ctx, device, standIns, when.due - (await mainNow(device)) + 2 * DAY + 30 * MINUTE);
  ctx.checkEqual(await runs(ctx, back), [], 'nothing ran while the app was off');
  ctx.step('the app was off through three run times');

  await ctx.ui.invoke(back, 'vault_unlock', { filePath: vaultAt(ctx, 'sc11'), masterPassword: password });
  const [run] = await waitForRuns(ctx, back, 1, 'one run once the app runs again');
  const started = (await repliedRun(ctx, back, run.chatId)).find((e) => e.type === 'scheduled_run');
  ctx.checkEqual([started?.schedule_id, started?.due, started?.late], [scheduled.id, when.due + 2 * DAY, true], 'one run started, for the newest missed run time, marked late');
  ctx.checkEqual(run.ranLate, true, 'the chat list says it ran late');
  await sleepGap(back, HOUR);
  ctx.checkEqual((await runs(ctx, back)).length, 1, 'an hour later still one run');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('running again: exactly one late run, and no more');
}

/**
 * A scheduled chat reaches a trusted vault. After a restart the user skips the start unlock and closes
 * the window to the tray. The run time passes: the run waits, a desktop notification says it waits for
 * an unlock, and the Scheduled group says so too. Once the vault is unlocked the run starts once, late,
 * and the notification goes away.
 */
export async function waitsOnUnlock(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const password = 'verify-scheduled-password-12';
  const device = await launchScheduledDevice(ctx, 'sc12', standIns, { password });
  const [{ id: vaultId }] = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults;
  await ctx.ui.invoke(device, 'vault_trust_grant', { vaultId, password });
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when, { reach: [vaultId] }));
  const [{ name: vaultName }] = scheduled.reach.vaults;

  const back = await offFor(ctx, device, standIns, 0);
  await ctx.ui.waitFor(() => ctx.ui.exists(back, '[data-cv-start-unlock]'), { timeoutMs: 60_000, label: 'the start unlock prompt' });
  await ctx.ui.clickText(back, 'Not now', { exact: true, selector: '[data-cv-start-unlock] button' });
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(back, '[data-cv-start-unlock]')), { label: 'the prompt closed' });
  await closeToTray(back);
  await ctx.ui.waitFor(async () => (await trayState(back)).visible === false, { label: 'the window closed to the tray' });
  ctx.step('restarted, skipped the start unlock, and closed the window to the tray');

  await sleepGap(back, when.due - (await mainNow(back)) + 30 * MINUTE);
  const notice = await ctx.ui.waitFor(async () => (await notifications(back)).find((n) => n.title === 'Backup check waits for an unlock') ?? null, { label: 'the unlock notification' });
  ctx.checkEqual([notice.body, notice.actions, notice.closed], [`Its run is due. Unlock ${vaultName} in Conduit to start it.`, ['Open Conduit'], false], 'a desktop notification says the run waits for the vault to be unlocked');
  const [waiting] = (await ctx.ui.invoke(back, 'scheduled_list')).scheduled;
  ctx.checkEqual(waiting.waiting, { on: 'vaults', vaults: [{ id: vaultId, name: vaultName }] }, 'the run waits for the vault');
  ctx.checkEqual(await runs(ctx, back), [], 'no run started while the vault was locked');
  await sleepGap(back, HOUR);
  ctx.checkEqual((await notifications(back)).filter((n) => n.title === 'Backup check waits for an unlock').length, 1, 'the user is told once, not again on each check');
  ctx.step('the run time passed with the vault locked: the run waits and a notification says so');

  await ctx.ui.invoke(back, 'vault_unlock', { filePath: vaultAt(ctx, 'sc12'), masterPassword: password });
  const [run] = await waitForRuns(ctx, back, 1, 'the run started after the unlock');
  const started = (await repliedRun(ctx, back, run.chatId)).find((e) => e.type === 'scheduled_run');
  ctx.checkEqual([started?.schedule_id, started?.due, started?.late], [scheduled.id, when.due, true], 'once unlocked, the run started once, late');
  await ctx.ui.waitFor(async () => (await notifications(back)).find((n) => n.title === 'Backup check waits for an unlock')?.closed === true, { label: 'the notification went away' });
  const [after] = (await ctx.ui.invoke(back, 'scheduled_list')).scheduled;
  ctx.checkEqual([after.waiting, after.nextRunAt], [null, when.due + DAY], 'nothing waits, and the next run is tomorrow');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('unlocked: the run started once, late, and the notification went away');
}
