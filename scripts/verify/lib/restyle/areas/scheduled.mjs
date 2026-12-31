// The Chats pane with a history in it, and scheduled chats: none, some, their runs, the dialogs, a run that waits.

import { area } from '../area.mjs';
import { START, minutesAgo } from '../clock.mjs';
import { openAcme } from '../stage.mjs';
import { answerCalls, closeDialog, gone, press, pressCss, see, seeElement } from '../steps.mjs';
import { typeInto } from '../../ui.mjs';

const LIST = '[data-cv-chat-list]';
const at = (minutes) => Date.parse(minutesAgo(minutes));
const HOUR = 60;
const DAY = 24 * HOUR;

const chat = (chatId, title, minutes, over = {}) => ({ chatId, provider: 'claude', title, autoTitled: false, createdAt: at(minutes + 10), updatedAt: at(minutes), pinned: false, archived: false, live: false, running: false, paused: false, failed: false, scheduleId: null, ranLate: false, ...over });
const CHATS = [
  chat('c1', 'Add an index for slow orders', 33),
  chat('c2', 'Certificates that end this month', 90, { provider: 'codex' }),
  chat('c3', 'Move the print server', 3 * HOUR, { paused: true }),
  chat('c4', 'Weekly patch round', 2 * DAY, { pinned: true }),
  chat('c5', 'Why did the nightly backup stop halfway through the second volume', DAY + HOUR),
  chat('c6', 'New laptop for reception', 6 * DAY),
  chat('c7', 'Old VPN questions', 30 * DAY, { archived: true }),
  chat('r1', 'Night watch', 8 * HOUR, { scheduleId: 's1' }),
  chat('r2', 'Night watch', DAY + 8 * HOUR, { scheduleId: 's1', failed: true }),
  chat('r3', 'Night watch', 2 * DAY + 8 * HOUR, { scheduleId: 's1', ranLate: true }),
];

const schedule = (id, name, over = {}) => ({
  id, name, instructions: 'Check the shop and the servers behind it. Ask me before you change anything.', provider: 'claude', model: null, effort: null, approvalMode: 'ask_for_changes', reach: { kind: 'all' }, memoryOff: false,
  timing: { kind: 'daily', hour: 2, minute: 30 }, ownerId: null, paused: false, createdAt: at(20 * DAY), since: at(8 * HOUR), lastRunChatId: null, nextRunAt: START + 16 * HOUR * 60_000 + 6 * 60_000, waiting: null, ...over,
});
const SCHEDULES = [
  schedule('s1', 'Night watch'),
  schedule('s2', 'Monday patch report', { provider: 'codex', timing: { kind: 'weekly', weekday: 1, hour: 8, minute: 0 }, nextRunAt: null, paused: true }),
  schedule('s3', 'Certificates check', { timing: { kind: 'monthly', day: 1, hour: 9, minute: 0 }, waiting: { on: 'any_vault' }, nextRunAt: START + 18 * DAY * 60_000 }),
];

const refresh = (d) => d.page.evaluate(async () => {
  const [{ useChatListStore }, { useScheduledChatsStore }] = await Promise.all([import('/src/stores/chatListStore.ts'), import('/src/stores/scheduledChatsStore.ts')]);
  await useChatListStore.getState().refresh();
  await useScheduledChatsStore.getState().refresh();
});

export default area({
  id: 'scheduled',
  title: 'The Chats pane with a history, and scheduled chats',
  device: 'rsch',
  async run(s) {
    const { d } = s;
    await openAcme(d);
    await s.part('none yet', async () => {
      await pressCss(d, `${LIST} [data-cv-scheduled-toggle]`);
      await seeElement(d, '[data-cv-scheduled-empty]');
      await s.shot('scheduled-none', { region: 'chats' });
      await press(d, 'New scheduled chat', { scope: LIST });
      await see(d, 'Instructions');
      await s.shot('scheduled-new');
      await closeDialog(d);
      await pressCss(d, `${LIST} [data-cv-scheduled-back]`);
    });
    await answerCalls(d, { chat_list: { chats: CHATS }, scheduled_list: { scheduled: SCHEDULES, saving: 'saved' }, chat_search: { chatIds: ['c5', 'c1'], snippets: { c1: '...the backup window starts at 2 AM...' } } });
    await refresh(d);
    await s.part('chat list', async () => {
      await see(d, 'Certificates that end this month', { scope: LIST });
      await s.shot('chat-list', { region: 'chats' });
      await pressCss(d, `${LIST} [data-cv-chat-archived-toggle]`);
      await see(d, 'Old VPN questions', { scope: LIST });
      await s.shot('chat-list-archived', { region: 'chats' });
      await pressCss(d, `${LIST} [data-cv-chat-archived-toggle]`);
    });
    await s.part('chat search', async () => {
      await typeInto(d, `[data-cv-shell-chats] input`, 'backup');
      await see(d, 'the backup window', { scope: LIST });
      await s.shot('chat-list-search', { region: 'chats' });
      await typeInto(d, `[data-cv-shell-chats] input`, '');
      await gone(d, 'the backup window');
    });
    await s.part('scheduled', async () => {
      await pressCss(d, `${LIST} [data-cv-scheduled-toggle]`);
      await see(d, 'Night watch', { scope: '[data-cv-scheduled-list]' });
      await s.shot('scheduled', { region: 'chats' });
      await press(d, 'Runs', { scope: '[data-cv-scheduled-chat="s1"]', exact: false });
      await seeElement(d, '[data-cv-scheduled-run]');
      await s.shot('scheduled-runs', { region: 'chats' });
    });
    await s.part('scheduled dialogs', async () => {
      await press(d, 'More', { scope: '[data-cv-scheduled-chat="s1"]' });
      await press(d, 'Change', { scope: '[role=menu]' });
      await see(d, 'Change scheduled chat');
      await s.shot('scheduled-change');
      await closeDialog(d);
      await press(d, 'More', { scope: '[data-cv-scheduled-chat="s1"]' });
      await press(d, 'Delete', { scope: '[role=menu]' });
      await see(d, 'Delete this scheduled chat?');
      await s.shot('scheduled-delete');
      await closeDialog(d);
    });
  },
});
