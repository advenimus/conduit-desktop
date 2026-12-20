// The paid plan gate for scheduled chats: runs start on Pro and Team only, and the server decides each
// run. The plan is changed on the local Appwrite the way billing would, and the run time is passed on
// the movable clock.

import { launchScheduledDevice } from './scheduled-flows.mjs';
import { dueInTwoHours, runs, savedEvents, setup, waitForRuns } from './scheduled-run-scenarios.mjs';
import { mainNow, notifications, sleepGap } from './trust-flows.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIST = '[data-cv-chat-list]';
const PLAN_LINE = 'Scheduled chats run on Pro and Team. They are kept and run again on those plans.';
const PLAN_MESSAGE = 'Scheduled chats run on the Pro and Team plans. Upgrade to run this one.';

async function passRunTime(device, due) {
  await sleepGap(device, Math.max(0, due - (await mainNow(device))) + MINUTE);
}

/** The Scheduled view, open over the chat list; one sliding back down after closing is inert. */
const SCHEDULED_VIEW = `${LIST} [data-cv-scheduled]:not([inert])`;

async function showScheduled(ctx, device) {
  if (!(await device.page.$(SCHEDULED_VIEW))) await ctx.ui.clickSelector(device, `${LIST} [data-cv-scheduled-toggle]`);
  await ctx.ui.waitFor(async () => (await device.page.$(SCHEDULED_VIEW)) !== null, { label: 'the Scheduled view' });
}

const scheduledText = (device) => device.page.evaluate((list) => document.querySelector(`${list} [data-cv-scheduled]`)?.innerText.replace(/\s+/g, ' ').trim() ?? '', LIST);

/** What the server itself answers the user: the gate the app asks before each run. */
async function serverAllows(ctx, user) {
  const { data, error } = await (await ctx.userDb(user)).rpc('scheduled_runs_allowed', {});
  if (error) throw new Error(`scheduled_runs_allowed failed: ${error.code} ${error.message}`);
  return data?.allowed;
}

async function onlyScheduled(ctx, device) {
  return (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
}

/** The run time passes and the scheduled chat waits on the plan: no run, and no unlock notice. */
async function checkRefused(ctx, device, label) {
  const [chat] = await ctx.ui.waitFor(async () => {
    const list = await onlyScheduled(ctx, device);
    return list[0]?.waiting?.on === 'plan' ? list : null;
  }, { label: `${device.name}: the run waits on the plan` });
  ctx.checkEqual(chat.waiting, { on: 'plan' }, `${label}: the due run waits on the plan`);
  ctx.checkEqual(await runs(ctx, device), [], `${label}: no run started`);
  ctx.checkEqual((await notifications(device)).filter((n) => n.title.endsWith('waits for an unlock')), [], `${label}: no unlock notice`);
  return chat;
}

/**
 * A Free account creates a scheduled chat. The run time passes: no run starts, the Scheduled view
 * says scheduled chats run on Pro and Team with See plans, and Run now is refused. A Team account's
 * scheduled chat runs at its time.
 */
export async function freePlanNoRuns(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const free = await ctx.createUser('free');
  const device = await launchScheduledDevice(ctx, 'sc30', standIns, { password: 'verify-scheduled-password-30', user: free });
  ctx.checkEqual(await serverAllows(ctx, free), false, 'the server refuses scheduled runs on Free');
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when));
  ctx.checkEqual(scheduled.waiting, null, 'Free can set up a scheduled chat; nothing waits before its run time');
  await passRunTime(device, when.due);
  await checkRefused(ctx, device, 'on Free');
  await showScheduled(ctx, device);
  await ctx.ui.waitFor(async () => (await scheduledText(device)).includes(PLAN_LINE), { label: 'the plan line in the Scheduled view' });
  const text = await scheduledText(device);
  ctx.check(text.includes('Runs on Pro and Team') && text.includes('See plans'), `the row says it runs on Pro and Team, with See plans: ${text.slice(0, 300)}`);
  await ctx.shot(device, 'free-plan-run-refused');
  const runNow = await ctx.ui.invokeResult(device, 'scheduled_run_now', { id: scheduled.id });
  ctx.check(!runNow.ok && String(runNow.error).includes(PLAN_MESSAGE), `Run now is refused on Free: ${JSON.stringify(runNow).slice(0, 200)}`);
  await sleepGap(device, HOUR);
  ctx.checkEqual(await runs(ctx, device), [], 'an hour later still no run');
  ctx.step('on Free the run time passed: no run, the Scheduled view says Pro and Team with See plans, Run now refused');

  const teamStandIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const team = await ctx.createUser('team');
  ctx.checkEqual(await serverAllows(ctx, team), true, 'the server allows scheduled runs on Team');
  const teamDevice = await launchScheduledDevice(ctx, 'sc31', teamStandIns, { password: 'verify-scheduled-password-31', user: team });
  const teamWhen = await dueInTwoHours(teamDevice);
  const made = (await ctx.ui.invoke(teamDevice, 'scheduled_create', setup(teamWhen))).scheduled;
  await passRunTime(teamDevice, teamWhen.due);
  const [run] = await waitForRuns(ctx, teamDevice, 1, 'the Team run started');
  ctx.checkEqual(run.scheduleId, made.id, 'on Team the run started at its time');
  ctx.checkEqual(teamStandIns.claude.state().diverged, null, 'the Team run matched the recording');
  ctx.step('on Team the run started at its time');
}

/**
 * A Pro account's scheduled chat runs. The plan ends: the next run times pass with no run, the
 * scheduled chat is kept and waits on the plan. On renewal one run starts, late, and no more.
 */
export async function planEndsRunsStopKept(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind', 'fork-rewind'] });
  const user = await ctx.createUser('pro');
  const device = await launchScheduledDevice(ctx, 'sc32', standIns, { password: 'verify-scheduled-password-32', user });
  ctx.checkEqual(await serverAllows(ctx, user), true, 'the server allows scheduled runs on Pro');
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when));
  await passRunTime(device, when.due);
  const [first] = await waitForRuns(ctx, device, 1, 'the Pro run started');
  await ctx.ui.waitFor(async () => (await savedEvents(ctx, device, first.chatId)).some((e) => e.type === 'turn_ended'), { label: 'the first run finished' });
  ctx.step('on Pro the run started at its time');

  await ctx.setTier(user.id, 'free');
  ctx.checkEqual(await serverAllows(ctx, user), false, 'once the plan ends the server refuses');
  await sleepGap(device, 2 * DAY);
  const [kept] = await ctx.ui.waitFor(async () => {
    const list = await onlyScheduled(ctx, device);
    return list[0]?.waiting?.on === 'plan' ? list : null;
  }, { label: 'the run waits on the plan' });
  ctx.checkEqual([kept.id, kept.name, kept.timing], [scheduled.id, scheduled.name, scheduled.timing], 'the scheduled chat is kept as it was');
  ctx.checkEqual((await runs(ctx, device)).length, 1, 'two run times passed after the plan ended, and no run started');
  ctx.checkEqual((await notifications(device)).filter((n) => n.title.endsWith('waits for an unlock')), [], 'no unlock notice for a run the plan refused');
  await showScheduled(ctx, device);
  await ctx.ui.waitFor(async () => (await scheduledText(device)).includes(PLAN_LINE), { label: 'the plan line' });
  await ctx.shot(device, 'plan-ended-run-waits');
  ctx.step('the plan ended: run times passed with no run, the scheduled chat kept and waiting on the plan');

  await ctx.setTier(user.id, 'pro');
  ctx.checkEqual(await serverAllows(ctx, user), true, 'on renewal the server allows again');
  await sleepGap(device, MINUTE);
  const both = await waitForRuns(ctx, device, 2, 'the run after renewal');
  const started = (await savedEvents(ctx, device, both[1].chatId)).find((e) => e.type === 'scheduled_run');
  ctx.checkEqual([started?.schedule_id, started?.due, started?.late], [scheduled.id, when.due + 2 * DAY, true], 'on renewal one run started, for the newest missed time, late');
  await sleepGap(device, HOUR);
  ctx.checkEqual((await runs(ctx, device)).length, 2, 'an hour later no more runs');
  const [after] = await onlyScheduled(ctx, device);
  ctx.checkEqual(after.waiting, null, 'nothing waits after renewal');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the runs matched the recordings');
  ctx.step('renewed: one late run started, and no more');
}
