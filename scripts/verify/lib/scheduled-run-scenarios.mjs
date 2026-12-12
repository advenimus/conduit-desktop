// Scheduled chats on a timer, on the provider stand-ins with a movable main clock. A scheduled chat is
// set up in the app (or over its IPC), the clock is moved past its run time and the computer "wakes"
// (sleepGap's resume makes the scheduler check), and the run shows up as a normal chat. Runs that
// need the user wait in Needs you and never time out.

import { pendingQuestions } from './approval-flows.mjs';
import { selectOption } from './ui-forms.mjs';
import { launchScheduledDevice } from './scheduled-flows.mjs';
import { closeToTray, mainNow, notifications, sleepGap, trayState } from './trust-flows.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIST = '[data-cv-chat-list]';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const DIALOG = '[role=dialog]';

/** A daily run time two hours after the device's moved clock, on a whole minute: {hour, minute, due}. */
export async function dueInTwoHours(device) {
  const at = new Date((await mainNow(device)) + 2 * HOUR);
  at.setSeconds(0, 0);
  return { hour: at.getHours(), minute: at.getMinutes(), due: at.getTime() };
}

const pad = (n) => String(n).padStart(2, '0');

/** The runs of scheduled chats in the chat list, oldest first. */
export async function runs(ctx, device) {
  const { chats } = await ctx.ui.invoke(device, 'chat_list');
  return chats.filter((c) => c.scheduleId).sort((a, b) => a.createdAt - b.createdAt);
}

export function waitForRuns(ctx, device, count, label) {
  return ctx.ui.waitFor(async () => {
    const found = await runs(ctx, device);
    return found.length === count ? found : null;
  }, { label: `${device.name}: ${label}` });
}

/** Moves the clock to just past `due` and wakes the computer, which makes the scheduler check. */
async function passRunTime(device, due) {
  const now = await mainNow(device);
  await sleepGap(device, Math.max(0, due - now) + MINUTE);
}

export async function savedEvents(ctx, device, chatId) {
  return (await ctx.ui.invoke(device, 'chat_saved_read', { chatId })).chat?.events ?? [];
}

const agentText = (events) => events.filter((e) => e.type === 'text_delta').map((e) => e.text).join('');

export function setup(when, over = {}) {
  return {
    name: 'Backup check',
    instructions: 'Check the backups on nas-01.',
    provider: 'claude',
    model: null,
    approvalMode: 'ask',
    reach: 'all',
    timing: { kind: 'daily', hour: when.hour, minute: when.minute },
    ...over,
  };
}

/** The Scheduled view, open over the chat list; one sliding back down after closing is inert. */
const SCHEDULED_VIEW = `${LIST} [data-cv-scheduled]:not([inert])`;

async function showScheduled(ctx, device) {
  const open = await device.page.$(SCHEDULED_VIEW);
  if (!open) await ctx.ui.clickSelector(device, `${LIST} [data-cv-scheduled-toggle]`);
  await ctx.ui.waitFor(async () => (await device.page.$(SCHEDULED_VIEW)) !== null, { label: 'the Scheduled view' });
  await ctx.ui.waitFor(() => device.page.evaluate((view) => document.querySelector(view)?.getAnimations().length === 0, SCHEDULED_VIEW), { label: 'the Scheduled view risen' });
}

/** The Scheduled view's screenshots are taken in the dark theme, as the owner uses the app. */
async function inDarkTheme(ctx, device) {
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:theme-change', { theme: 'dark' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.documentElement.classList.contains('dark')), { label: 'the dark theme' });
}

/** Fills the scheduled chat dialog that is open. */
async function fillDialog(ctx, device, { name, instructions, time, mode }) {
  if (name !== undefined) await ctx.ui.typeInto(device, `${DIALOG} input[aria-label="Name"]`, name);
  if (instructions !== undefined) await ctx.ui.typeInto(device, `${DIALOG} textarea[aria-label="Instructions"]`, instructions);
  if (time !== undefined) await ctx.ui.typeInto(device, `${DIALOG} input[aria-label="Time"]`, time);
  if (mode !== undefined) await selectOption(device, `${DIALOG} select[aria-label="Approval mode"]`, mode);
}

const scheduledRows = (device) =>
  device.page.evaluate((list) => [...document.querySelectorAll(`${list} [data-cv-scheduled-chat]`)].map((el) => el.innerText.replace(/\s+/g, ' ').trim()), LIST);

/**
 * The user creates a daily scheduled chat in the app and changes it, with no question; once the clock
 * passes its time a run starts by itself, shows in the list as a normal chat marked as a scheduled run,
 * says what it is, replies, and the next run is the next day. An hour later nothing else ran.
 */
export async function runFiresOnTime(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await launchScheduledDevice(ctx, 'sc3', standIns, { password: 'verify-scheduled-password-3' });
  const when = await dueInTwoHours(device);
  await showScheduled(ctx, device);
  await ctx.ui.clickText(device, 'New scheduled chat', { exact: true, selector: `${LIST} button` });
  await fillDialog(ctx, device, { name: 'Backup check', instructions: 'Check the backups on nas-01.', time: `${pad(when.hour)}:${pad(when.minute)}` });
  await ctx.shot(device, 'new-scheduled-chat');
  await ctx.ui.clickText(device, 'Create', { exact: true, selector: `${DIALOG} button` });
  await ctx.ui.waitFor(async () => (await scheduledRows(device)).length === 1 && (await device.page.$(DIALOG)) === null, { label: 'the scheduled chat in the list' });
  ctx.checkEqual(await pendingQuestions(device), [], 'creating a scheduled chat in the app asked nothing');
  const [made] = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
  ctx.checkEqual([made.name, made.approvalMode, made.reach, made.timing], ['Backup check', 'ask_for_changes', { kind: 'all' }, { kind: 'daily', hour: when.hour, minute: when.minute }], 'the scheduled chat has the setup the user gave');
  ctx.checkEqual(made.nextRunAt, when.due, 'its next run is the time set, later today');
  ctx.step('the user created a daily scheduled chat in the app, with no question');

  await passRunTime(device, when.due);
  const [run] = await waitForRuns(ctx, device, 1, 'one run in the chat list');
  ctx.checkEqual([run.scheduleId, run.title], [made.id, 'Check the backups on nas-01.'], 'the run is a normal chat of the scheduled chat, named by its instructions');
  const events = await ctx.ui.waitFor(async () => {
    const e = await savedEvents(ctx, device, run.chatId);
    return e.some((x) => x.type === 'turn_ended') ? e : null;
  }, { label: 'the run replied' });
  const started = events.find((e) => e.type === 'scheduled_run');
  ctx.checkEqual([started?.schedule_id, started?.due], [made.id, when.due], 'the run records its scheduled chat and run time');
  const first = events.find((e) => e.type === 'user_message');
  ctx.checkEqual([first?.text, first?.context], ['Check the backups on nas-01.', 'Scheduled run of Backup check'], 'its first message is the instructions, labelled as a scheduled run');
  ctx.checkEqual(events.find((e) => e.type === 'approval_mode')?.mode, 'ask_for_changes', "the run is in the scheduled chat's own approval mode");
  ctx.checkEqual(agentText(events), 'ok', 'the agent replied in the run');
  await ctx.ui.waitFor(async () => (await device.page.$(`${LIST} [data-cv-chat-entry="${run.chatId}"] [data-cv-chat-scheduled]`)) !== null, { label: 'the run marked as a scheduled run in the list' });
  const [after] = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
  ctx.checkEqual([after.nextRunAt, after.lastRunChatId], [when.due + DAY, run.chatId], 'the next run is the same time tomorrow');
  await ctx.shot(device, 'run-in-chat-list');
  ctx.step('the clock passed the run time: one run started by itself as a normal chat and replied');

  await sleepGap(device, HOUR);
  await ctx.ui.invoke(device, 'scheduled_list');
  ctx.checkEqual((await runs(ctx, device)).length, 1, 'an hour later nothing else ran');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('an hour later still one run');
}

/** The user creates a scheduled chat in the app, then changes and pauses it; nothing asks. */
export async function userCreatesWithoutQuestion(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await launchScheduledDevice(ctx, 'sc7', standIns, { password: 'verify-scheduled-password-7' });
  await inDarkTheme(ctx, device);
  await showScheduled(ctx, device);
  await ctx.shot(device, 'scheduled-view-empty');
  await ctx.ui.clickText(device, 'New scheduled chat', { exact: true, selector: `${LIST} button` });
  await fillDialog(ctx, device, { name: 'Patch report', instructions: 'List the servers that need patches.', time: '08:15', mode: 'full_auto' });
  await ctx.ui.clickText(device, 'Create', { exact: true, selector: `${DIALOG} button` });
  await ctx.ui.waitFor(async () => (await scheduledRows(device)).length === 1 && (await device.page.$(DIALOG)) === null, { label: 'created' });
  ctx.check((await scheduledRows(device))[0].includes('Every day at 8:15 AM'), `the row says when it runs: ${(await scheduledRows(device))[0]}`);

  await ctx.ui.clickSelector(device, `${LIST} [data-cv-scheduled-chat] button[aria-label="More"]`);
  await ctx.ui.clickText(device, 'Change', { exact: true, selector: '[role=menuitem]' });
  await ctx.ui.waitFor(async () => (await device.page.$(DIALOG)) !== null, { label: 'the change dialog' });
  await fillDialog(ctx, device, { name: 'Weekly patch report' });
  await selectOption(device, `${DIALOG} select[aria-label="Repeats"]`, 'weekly');
  await selectOption(device, `${DIALOG} select[aria-label="Day of the week"]`, '1');
  await ctx.shot(device, 'change-scheduled-chat');
  await ctx.ui.clickText(device, 'Save', { exact: true, selector: `${DIALOG} button` });
  await ctx.ui.waitFor(async () => (await device.page.$(DIALOG)) === null && (await scheduledRows(device))[0]?.includes('Weekly patch report'), { label: 'changed' });
  const [changed] = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
  ctx.checkEqual([changed.name, changed.approvalMode, changed.timing], ['Weekly patch report', 'full_auto', { kind: 'weekly', weekday: 1, hour: 8, minute: 15 }], 'the change was saved');
  await ctx.ui.invoke(device, 'scheduled_set_paused', { id: changed.id, paused: true });
  ctx.check((await ctx.ui.waitFor(async () => ((await scheduledRows(device))[0]?.includes('Paused') ? scheduledRows(device) : null), { label: 'paused row' }))[0].includes('Paused'), 'the row says Paused');
  ctx.checkEqual(await pendingQuestions(device), [], 'creating, changing and pausing asked nothing');
  await ctx.shot(device, 'scheduled-group');
  ctx.step('created, changed and paused a scheduled chat in the app with no question');

  await ctx.ui.clickSelector(device, `${LIST} [data-cv-scheduled-chat] button[aria-label="Run now"]`);
  await ctx.ui.waitFor(async () => device.page.evaluate((box) => (document.querySelector(box)?.textContent ?? '').includes('List the servers that need patches.'), `${CHAT} [data-cv-chat-user]`), { label: 'Run now opened the run, with its instructions as the first message' });
  const [run] = await runs(ctx, device);
  ctx.check(run !== undefined && (await savedEvents(ctx, device, run.chatId)).some((e) => e.type === 'scheduled_run' && e.schedule_id === changed.id), 'the run is recorded against its scheduled chat');
  await ctx.ui.waitFor(async () => device.page.evaluate((id) => document.querySelector(`[data-cv-chat-entry="${id}"] [data-cv-chat-schedule-name]`)?.textContent ?? null, run.chatId).then((t) => t === 'From Weekly patch report'), { label: "the run's row names its scheduled chat" });
  await ctx.shot(device, 'run-now-opened');
  ctx.step('Run now opened the run, and its row in the list names the scheduled chat');
}

/**
 * A run in Ask needs the user: it pauses with "needs you" (the question waits in Needs you, the run is
 * in Working now, a notification tells the desktop). A day later the same question still waits and the
 * next run waits for it; nothing timed out. Once answered, the run finishes and the waiting run starts.
 */
export async function runPausesOnNeedsYou(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes', 'fork-rewind'] });
  const device = await launchScheduledDevice(ctx, 'sc4', standIns, { password: 'verify-scheduled-password-4' });
  await inDarkTheme(ctx, device);
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when));
  await passRunTime(device, when.due);
  const [run] = await waitForRuns(ctx, device, 1, 'the run started');
  const question = await ctx.ui.waitFor(async () => (await pendingQuestions(device))[0] ?? null, { label: 'the run asked' });
  ctx.checkEqual([question.kind, question.detail?.tool], ['normal', 'entry_info'], "the run asks before a Look, in its scheduled chat's Ask mode");
  await ctx.ui.clickSelector(device, `${LIST} [role=tab][data-value="needs_you"]`);
  await ctx.ui.waitFor(async () => (await device.page.$$(`${LIST} [data-cv-needs-you-item]`)).length === 1, { label: 'the question in Needs you' });
  await ctx.ui.clickSelector(device, `${LIST} [role=tab][data-value="all"]`);
  await ctx.ui.waitFor(async () => (await device.page.$(`${LIST} [data-cv-chat-group="working"] [data-cv-chat-entry="${run.chatId}"][data-cv-chat-activity="needs_you"]`)) !== null, { label: 'the run in Working now, marked Needs you' });
  const notes = await notifications(device);
  ctx.check(notes.some((n) => !n.closed), `a desktop notification says the agent needs the user: ${JSON.stringify(notes.map((n) => n.title))}`);
  await ctx.shot(device, 'run-needs-you');
  ctx.step('the run paused on "needs you": in Needs you, in Working now, and a notification');

  await sleepGap(device, DAY);
  const still = await pendingQuestions(device);
  ctx.checkEqual(still.map((q) => q.request_id), [question.request_id], 'a day later the same question still waits');
  ctx.checkEqual((await runs(ctx, device)).length, 1, 'the next run time passed, and no second run started');
  const [waiting] = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
  ctx.checkEqual(waiting.waiting, { on: 'previous_run', chatId: run.chatId }, 'the next run waits for this one to finish');
  await showScheduled(ctx, device);
  ctx.check((await scheduledRows(device))[0].includes('A run waits for the last run to finish'), `the Scheduled view says a run waits: ${(await scheduledRows(device))[0]}`);
  await ctx.shot(device, 'run-still-waits-a-day-later');
  ctx.step('a day later: the question still waits, nothing timed out, and the next run waits for it');

  const answered = await ctx.ui.invokeResult(device, 'approval_respond', { request_id: question.request_id, choice: 'once' });
  ctx.check(answered.ok, `Once was taken: ${JSON.stringify(answered).slice(0, 160)}`);
  await ctx.ui.waitFor(async () => (await savedEvents(ctx, device, run.chatId)).some((e) => e.type === 'turn_ended'), { label: 'the run finished' });
  const both = await waitForRuns(ctx, device, 2, 'the waiting run started');
  const next = (await savedEvents(ctx, device, both[1].chatId)).find((e) => e.type === 'scheduled_run');
  ctx.checkEqual([next?.schedule_id, next?.due], [scheduled.id, when.due + DAY], 'once the run finished, the run that waited started, once');
  await showScheduled(ctx, device);
  const listed = await ctx.ui.waitFor(async () => {
    const ids = await device.page.evaluate((list) => [...document.querySelectorAll(`${list} [data-cv-scheduled-run]`)].map((el) => el.getAttribute('data-cv-scheduled-run')), LIST);
    return ids.length === 2 ? ids : null;
  }, { label: 'both runs in the Scheduled view' });
  ctx.checkEqual(listed, [both[1].chatId, run.chatId], "the Scheduled view lists the scheduled chat's runs, newest first");
  await ctx.shot(device, 'scheduled-view-history');
  await ctx.ui.clickSelector(device, `${LIST} [data-cv-scheduled-chat] button[aria-expanded="true"]`);
  await ctx.ui.waitFor(async () => (await device.page.$(`${LIST} [data-cv-scheduled-history]`)) === null, { label: 'the runs folded away' });
  await ctx.shot(device, 'scheduled-view-collapsed');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the runs matched the recordings');
  ctx.step('answered: the run finished, then the run that waited started once');
}

async function sendInRun(ctx, device, text, replies) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(async () => {
    const view = await device.page.evaluate((chat) => {
      const root = document.querySelector(chat);
      return { replies: root?.querySelectorAll('[data-cv-chat-agent]').length ?? 0, status: root?.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null };
    }, CHAT);
    return view.replies === replies && view.status === 'ready';
  }, { label: `reply ${replies} in the run` });
}

/**
 * A scheduled chat in Full auto: its run's Look and changes run without asking, and an always-ask
 * action still asks with Once or Deny only, and still waits a day later.
 */
export async function alwaysAskInRunWaits(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const device = await launchScheduledDevice(ctx, 'sc5', standIns, { password: 'verify-scheduled-password-5' });
  const when = await dueInTwoHours(device);
  await ctx.ui.invoke(device, 'scheduled_create', setup(when, { approvalMode: 'full_auto', instructions: 'Look at web-01.' }));
  await passRunTime(device, when.due);
  const [run] = await waitForRuns(ctx, device, 1, 'the run started');
  await ctx.ui.waitFor(async () => (await savedEvents(ctx, device, run.chatId)).some((e) => e.type === 'turn_ended'), { label: 'the first turn ran' });
  ctx.checkEqual(await pendingQuestions(device), [], 'in Full auto the run looked without asking');

  await ctx.ui.clickSelector(device, `${LIST} [data-cv-chat-row="${run.chatId}"]`);
  await ctx.ui.waitFor(async () => (await device.page.$$(`${CHAT} [data-cv-chat-agent]`)).length === 1, { label: 'the run open in the Chat tab' });
  const turns = ['Note that web-01 is patched.', 'Look at web-01 again.', 'Look at db-01.', 'Note on db-01 that it is tuned.', 'Note on db-01 that it is tuned again.', 'Note on app-01 that it runs by itself.'];
  for (const [i, text] of turns.entries()) await sendInRun(ctx, device, text, i + 2);
  ctx.checkEqual(await pendingQuestions(device), [], 'every Look and change ran without asking');

  await ctx.ui.typeInto(device, MESSAGE_BOX, 'Delete the old credential.');
  await ctx.ui.clickSelector(device, SEND);
  const always = await ctx.ui.waitFor(async () => (await pendingQuestions(device))[0] ?? null, { label: 'the always-ask question' });
  ctx.checkEqual([always.kind, always.choices], ['always_ask', ['once', 'deny']], 'an always-ask action in the run asks, Once or Deny only');
  await sleepGap(device, DAY);
  ctx.checkEqual((await pendingQuestions(device)).map((q) => q.request_id), [always.request_id], 'a day later it still waits');
  await ctx.ui.waitFor(async () => (await device.page.$(CARD)) !== null, { label: 'the card in the run' });
  await ctx.shot(device, 'run-always-ask-waits');
  // The first Deny opens the note field; the second sends the answer.
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await ctx.ui.waitFor(async () => (await pendingQuestions(device)).length === 0, { label: 'answered' });
  const answers = standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
  ctx.checkEqual(answers, ['allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'deny'], 'seven calls ran by the mode; the always-ask one waited for the user');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('Full auto run: Looks and changes ran, the always-ask action waited a day for the user');
}

/** With the window closed to the tray and a trusted vault, a run starts and the tray shows when it needs the user. */
export async function runsWithWindowClosed(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const password = 'verify-scheduled-password-6';
  const device = await launchScheduledDevice(ctx, 'sc6', standIns, { password });
  const [{ id: vaultId }] = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults;
  await ctx.ui.invoke(device, 'vault_trust_grant', { vaultId, password });
  const when = await dueInTwoHours(device);
  await ctx.ui.invoke(device, 'scheduled_create', setup(when, { reach: [vaultId] }));
  await closeToTray(device);
  await ctx.ui.waitFor(async () => (await trayState(device)).visible === false, { label: 'the window closed to the tray' });
  ctx.checkEqual((await ctx.ui.invoke(device, 'open_vaults_list')).vaults.length, 1, 'the trusted vault stays open with the window closed');

  await passRunTime(device, when.due);
  await waitForRuns(ctx, device, 1, 'a run started with the window closed');
  await ctx.ui.waitFor(async () => (await pendingQuestions(device)).length === 1, { label: 'the run asked' });
  const tray = await ctx.ui.waitFor(async () => {
    const t = await trayState(device);
    return t.menu.includes('Needs you') ? t : null;
  }, { label: 'the tray lists the run under Needs you' });
  ctx.checkEqual([tray.visible, tray.title], [false, '1'], 'the window stays closed and the tray counts one question');
  const notes = await notifications(device);
  ctx.check(notes.some((n) => !n.closed), `a desktop notification tells the user: ${JSON.stringify(notes.map((n) => n.title))}`);
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('with the window closed, the run started and the tray shows it needs the user');
}

