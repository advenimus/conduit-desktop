// Scheduled chats: chats that run by themselves on a timer. Scheduled chats are chats, so every
// scenario is wrapped in onProviderStandIns and never runs the owner's real Claude Code or Codex. The
// runnable scenarios prove the plumbing: a stand-in chat device whose main clock the harness moves.
// Runs are driven by moving the clock past a run time and waking the computer, which makes the
// scheduler check. Scheduled chats run on Pro and Team, so a device that runs them signs in to a Pro
// test user on the local Appwrite. The checks still pending wait for the changes that build them.

import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { chatReplies, launchScheduledDevice, sendAndWait } from '../lib/scheduled-flows.mjs';
import { agentChangeAlwaysAsks } from '../lib/scheduled-agent-scenario.mjs';
import { alwaysAskInRunWaits, runFiresOnTime, runPausesOnNeedsYou, runsWithWindowClosed, userCreatesWithoutQuestion } from '../lib/scheduled-run-scenarios.mjs';
import { catchUpOnceAfterRestart, catchUpOnceAfterSleep, waitsOnUnlock } from '../lib/scheduled-catch-up-scenarios.mjs';
import { freePlanNoRuns, planEndsRunsStopKept } from '../lib/scheduled-plan-scenarios.mjs';
import { clockOffset, mainNow, sleepGap } from '../lib/trust-flows.mjs';

const PASSWORD = 'verify-scheduled-password-1';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Real time that passes between two reads of the main clock in one scenario step.
const STEP_SLACK_MS = 60_000;

const aheadBy = (value) => value - Date.now();

/**
 * A stand-in chat device launched a day ahead reads the moved time in its main process, a chat replies
 * and the chat list dates it at the moved time. An 8 hour sleep then reports suspend and resume (what a
 * scheduler checks on) and the same chat replies again.
 */
async function movedClockChatReplies(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await launchScheduledDevice(ctx, 'sc1', standIns, { password: PASSWORD, clockOffsetMs: DAY, local: true });
  ctx.checkEqual(await clockOffset(device), DAY, 'the device starts a day ahead');
  ctx.check(Math.abs(aheadBy(await mainNow(device)) - DAY) < STEP_SLACK_MS, 'the main process reads the moved time');
  await ctx.ui.waitForText(device, 'Chat with Claude');

  const first = await sendAndWait(ctx, device, 'Remember the word APPLE. Reply ok.', 1);
  ctx.checkEqual(first.agent, ['ok'], 'the chat replies on the moved clock');
  const [listed] = (await ctx.ui.invoke(device, 'chat_list')).chats;
  ctx.check(listed && Math.abs(aheadBy(listed.createdAt) - DAY) < STEP_SLACK_MS, `the chat list dates the chat a day ahead (${listed ? Math.round(aheadBy(listed.createdAt) / HOUR) : 'no chat'} h)`);
  ctx.step('launched a day ahead: the main clock and the chat list read the moved time, and the chat replied');

  await ctx.ui.mainEval(device, ({ powerMonitor }) => {
    globalThis.__cvPowerEvents = [];
    for (const event of ['suspend', 'resume']) powerMonitor.on(event, () => globalThis.__cvPowerEvents.push(event));
  }, undefined, { label: 'record power events' });
  ctx.checkEqual(await sleepGap(device, 8 * HOUR), DAY + 8 * HOUR, 'an 8 hour sleep moves the clock on');
  ctx.checkEqual(await ctx.ui.mainEval(device, () => globalThis.__cvPowerEvents), ['suspend', 'resume'], 'the sleep reports suspend, then resume');
  const second = await sendAndWait(ctx, device, 'Remember the word BANANA. Reply ok.', 2);
  ctx.checkEqual(second.agent, ['ok', 'ok'], 'the same chat replies after the sleep');
  ctx.checkEqual((await chatReplies(device)).status, 'ready', 'the chat is ready, not waiting');
  await ctx.shot(device, 'chat-after-sleep');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('slept 8 hours: suspend and resume reported, and the chat replied again');
}

async function refusesDeviceWithoutStandIns(ctx) {
  const refused = (opts) => ctx.launchDevice('sc2', opts).then(() => null, (err) => err.message);
  const clockOnly = await refused({ env: { CV_CLOCK: '0' } });
  ctx.check(clockOnly?.includes('provider stand-ins'), `a device with a moved clock but no stand-ins env is refused: ${clockOnly}`);
  ctx.checkEqual(ctx.liveDevices().length, 0, 'no device was started');
  ctx.step('a scheduled chat device without the stand-ins env was refused before it started');
}

const MOVE = 'move the clock, then make the scheduler check';
const PENDING = [
];

export default {
  id: 'scheduled',
  title: 'Scheduled chats on the provider stand-ins, with a movable clock',
  scenarios: [
    {
      id: 'moved-clock-chat-replies',
      title: 'A stand-in chat device launched a day ahead reads the moved time, replies, and replies again after an 8 hour sleep',
      needsBackend: false,
      run: onProviderStandIns(movedClockChatReplies),
    },
    {
      id: 'refuses-device-without-stand-ins',
      title: 'A scheduled chat scenario cannot start a device without the provider stand-ins, even with a moved clock',
      needsBackend: false,
      run: onProviderStandIns(refusesDeviceWithoutStandIns),
    },
    {
      id: 'run-fires-on-time',
      title: 'A daily scheduled chat starts one run once its time passes, and the run shows as a normal chat marked as a scheduled run',
      needsBackend: true,
      run: onProviderStandIns(runFiresOnTime),
    },
    {
      id: 'run-pauses-on-needs-you',
      title: 'A run that needs the user pauses with "needs you", tells the desktop, and still waits a day later; nothing times out and the next run waits for it',
      needsBackend: true,
      run: onProviderStandIns(runPausesOnNeedsYou),
    },
    {
      id: 'always-ask-in-run-waits',
      title: "An always-ask action in a run waits even when the scheduled chat's own approval mode lets its other actions run",
      needsBackend: true,
      run: onProviderStandIns(alwaysAskInRunWaits),
    },
    {
      id: 'runs-with-window-closed',
      title: 'A run starts with the window closed to the tray, and the tray shows when it needs you',
      needsBackend: true,
      run: onProviderStandIns(runsWithWindowClosed),
    },
    {
      id: 'user-creates-without-question',
      title: 'The user creates and changes scheduled chats in the app with no question',
      needsBackend: true,
      run: onProviderStandIns(userCreatesWithoutQuestion),
    },
    {
      id: 'catch-up-once-after-sleep',
      title: 'After a sleep that missed several run times, exactly one late run starts, with a note that it ran late in the run and the chat list',
      needsBackend: true,
      run: onProviderStandIns(catchUpOnceAfterSleep),
    },
    {
      id: 'catch-up-once-after-restart',
      title: 'After the app was off past several run times, exactly one late run starts once it runs again',
      needsBackend: true,
      run: onProviderStandIns(catchUpOnceAfterRestart),
    },
    {
      id: 'waits-on-unlock',
      title: 'A run whose trusted vault was not unlocked at start tells the user it waits on an unlock, then runs once, late, after the unlock',
      needsBackend: true,
      run: onProviderStandIns(waitsOnUnlock),
    },
    {
      id: 'free-plan-no-runs',
      title: 'On Free scheduled runs are refused; on Pro and Team they run',
      needsBackend: true,
      run: onProviderStandIns(freePlanNoRuns),
    },
    {
      id: 'plan-ends-runs-stop-kept',
      title: 'When the paid plan ends runs stop and the scheduled chats are kept; on renewal they run again',
      needsBackend: true,
      run: onProviderStandIns(planEndsRunsStopKept),
    },
    {
      id: 'agent-change-always-asks',
      title: 'An agent creating, changing, pausing, resuming or deleting a scheduled chat asks with Once or Deny only, even in Full auto, showing the scheduled chat',
      needsBackend: false,
      run: onProviderStandIns(agentChangeAlwaysAsks),
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
