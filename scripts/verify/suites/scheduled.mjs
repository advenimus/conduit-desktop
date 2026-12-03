// Scheduled chats: chats that run by themselves on a timer. Scheduled chats are chats, so every
// scenario is wrapped in onProviderStandIns and never runs the owner's real Claude Code or Codex. The
// runnable scenarios prove the plumbing: a stand-in chat device whose main clock the harness moves.
// Runs are driven by moving the clock past a run time and waking the computer, which makes the
// scheduler check. The checks still pending wait for the changes that build them.

import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { chatReplies, launchScheduledDevice, sendAndWait } from '../lib/scheduled-flows.mjs';
import { agentChangeAlwaysAsks } from '../lib/scheduled-agent-scenario.mjs';
import { alwaysAskInRunWaits, runFiresOnTime, runPausesOnNeedsYou, runsWithWindowClosed, userCreatesWithoutQuestion } from '../lib/scheduled-run-scenarios.mjs';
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
  const device = await launchScheduledDevice(ctx, 'sc1', standIns, { password: PASSWORD, clockOffsetMs: DAY });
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
  ['catch-up-once-after-sleep', 'After a sleep that missed several firings, exactly one late run starts, with a note that it ran late', 'needs missed runs to catch up once (sleepGap over several firings)'],
  ['catch-up-once-after-restart', 'After the app was off past several firings, exactly one late run starts once it runs again, with a note', 'needs missed runs to catch up once (restartDevice keeps the moved clock)'],
  ['waits-on-unlock', 'A run whose trusted vault is not unlocked since start tells the user it waits on an unlock, then runs once, late, after the unlock', 'needs missed runs to catch up once and the start unlock for trusted vaults'],
  ['free-plan-no-runs', 'On Free scheduled runs are refused; on Pro and Team they run', 'needs the paid plan gate for scheduled chats'],
  ['plan-ends-runs-stop-kept', 'When the paid plan ends runs stop and the scheduled chats are kept; on renewal they run again', 'needs the paid plan gate for scheduled chats'],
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
      needsBackend: false,
      run: onProviderStandIns(runFiresOnTime),
    },
    {
      id: 'run-pauses-on-needs-you',
      title: 'A run that needs the user pauses with "needs you", tells the desktop, and still waits a day later; nothing times out and the next run waits for it',
      needsBackend: false,
      run: onProviderStandIns(runPausesOnNeedsYou),
    },
    {
      id: 'always-ask-in-run-waits',
      title: "An always-ask action in a run waits even when the scheduled chat's own approval mode lets its other actions run",
      needsBackend: false,
      run: onProviderStandIns(alwaysAskInRunWaits),
    },
    {
      id: 'runs-with-window-closed',
      title: 'A run starts with the window closed to the tray, and the tray shows when it needs you',
      needsBackend: false,
      run: onProviderStandIns(runsWithWindowClosed),
    },
    {
      id: 'user-creates-without-question',
      title: 'The user creates and changes scheduled chats in the app with no question',
      needsBackend: false,
      run: onProviderStandIns(userCreatesWithoutQuestion),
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
