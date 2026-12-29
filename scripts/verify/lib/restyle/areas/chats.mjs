// The Chat tab: a new chat, one that waits for an answer, a finished one with a session beside it, its menus.

import path from 'node:path';
import { area } from '../area.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { NARROW, WIDE, openAcme, openFolders, sizeWindow } from '../stage.mjs';
import { CHAT, closeDialog, gone, openSsh, openTab, press, pressCss, previewsDrawn, see, seeElement, until } from '../steps.mjs';
import { DONE, QUESTION, slowShop, writeTape } from '../tape.mjs';
import { typeInto } from '../../ui.mjs';

const VIEW = '[data-cv-chat]';
const CARD = `${VIEW} [data-cv-chat-question]`;
const LIST = '[data-cv-chat-list]';

const tapeOf = (ctx, mode, ids) => writeTape(path.join(ctx.run.runDir, 'tapes', `slow-shop-${mode}.jsonl`), 'restyle-slow-shop', slowShop(ids));

/** Gives the open session to the chat, as when its agent opened it, and shows it beside the chat. */
const beside = (d, sessionId) => d.page.evaluate(async (id) => {
  const [{ useSessionStore }, { useOpenSessionsStore }, { useChatStore }, { showChatSession }] = await Promise.all([
    import('/src/stores/sessionStore.ts'), import('/src/stores/openSessionsStore.ts'), import('/src/stores/chatStore.ts'), import('/src/lib/showSession.ts'),
  ]);
  const { chatId } = useChatStore.getState();
  useSessionStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === id ? { ...x, chatId } : x)) }));
  useOpenSessionsStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.sessionId === id ? { ...x, openedBy: { kind: 'chat', chatId, name: 'The shop feels slow today' }, takenOver: false } : x)) }));
  showChatSession(chatId, id);
}, sessionId);

const scrollChat = (d, to) => until(d, (where) => {
  const transcript = document.querySelector('[data-cv-chat-transcript]');
  let el = transcript;
  while (el && !(el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
  if (el) el.scrollTop = where === 'top' ? 0 : el.scrollHeight;
  return Boolean(transcript);
}, to, `the chat at its ${to}`);

/** To the end of the chat, by way of its top: the session card there only draws while it is in view, and the chat's width has changed. */
async function toTheEnd(d) {
  await scrollChat(d, 'top');
  await previewsDrawn(d);
  await scrollChat(d, 'bottom');
}

/** The question's id, once a new one is asked. */
const nextQuestion = (d, before) => until(d, ([css, old]) => {
  const card = [...document.querySelectorAll(css)].at(-1);
  const id = card?.getAttribute('data-cv-chat-question') ?? null;
  return id !== null && id !== old ? id : false;
}, [CARD, before], 'the chat asks');

const allow = (d, id) => press(d, 'Allow once', { scope: `${VIEW} [data-cv-chat-question="${id}"]` });

async function closeMenu(d, text) {
  await d.page.keyboard.press('Escape');
  await gone(d, text);
}

export default area({
  id: 'chats',
  title: 'Chats: new, waiting for an answer, finished with a session beside it, menus, narrow',
  device: 'rcha',
  // The recording has to be there at launch; the ids it names are only known once the vault is open.
  stage: (ctx, mode) => ({ tapes: { claude: [tapeOf(ctx, mode, { entryId: 'later', sessionId: 'later' })], codex: ['stream-reply'] } }),
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await openFolders(d, [folders.Production, folders.Databases]);
    await openTab(d, CHAT);
    await see(d, 'Chat with Claude');
    await s.part('new chat', async () => {
      await s.shot('chat-new', { region: 'window' });
      await pressCss(d, `${VIEW} [data-cv-chat-mode-button]`);
      await seeElement(d, '[data-cv-chat-mode-menu]');
      await s.shot('chat-mode-menu', { region: 'window' });
      await d.page.keyboard.press('Escape');
      await pressCss(d, `${VIEW} [data-cv-chat-model]`);
      await seeElement(d, '[data-cv-chat-model-menu]');
      await s.shot('chat-model-menu', { region: 'window' });
      await d.page.keyboard.press('Escape');
      await press(d, 'Codex', { scope: VIEW });
      await see(d, 'Chat with Codex');
      await s.shot('chat-new-codex');
      await press(d, 'Claude', { scope: VIEW });
      await see(d, 'Chat with Claude');
    });
    // The rest is one conversation, so it is one part: without the question there is no answer.
    await s.part('conversation', async () => {
      const db = await openSsh(s.ctx, d, ids.db, SHELLS.db, ADDRESS.db);
      tapeOf(s.ctx, s.mode, { entryId: ids.db, sessionId: db });
      await openTab(d, CHAT);
      await typeInto(d, `${VIEW} textarea[aria-label="Message"]`, QUESTION);
      await s.shot('chat-typed');
      await press(d, 'Send', { scope: VIEW });
      const first = await nextQuestion(d, null);
      await allow(d, first);
      const second = await nextQuestion(d, first);
      await see(d, 'create index', { scope: CARD });
      await seeElement(d, `${LIST} [data-cv-chat-activity="needs_you"]`);
      await scrollChat(d, 'bottom');
      await s.shot('chat-asks', { region: 'content' });
      await press(d, 'Needs you', { scope: LIST, exact: false });
      await seeElement(d, '[data-cv-needs-you-item]');
      await s.shot('chat-list-needs-you', { region: 'chats' });
      await press(d, 'All chats', { scope: LIST });
      await beside(d, db);
      await see(d, 'is driving db-01');
      await toTheEnd(d);
      await s.shot('chat-asks-beside', { region: 'window' });
      await allow(d, second);
      await see(d, DONE, { scope: VIEW });
      await until(d, (css) => document.querySelector(`${css} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status') === 'ready', VIEW, 'the reply is done');
      await seeElement(d, `${LIST} [data-cv-chat-group="today"] [data-cv-chat-entry]`);
      await beside(d, db);
      await toTheEnd(d);
      await s.shot('chat-done-beside', { region: 'window' });
      await scrollChat(d, 'top');
      await s.shot('chat-done-top', { region: 'content' });
      await until(d, (css) => {
        const rows = [...document.querySelectorAll(`${css} details[data-cv-chat-tool]`)];
        for (const r of rows) r.open = true;
        return rows.length > 0;
      }, VIEW, 'tool rows open');
      await s.shot('chat-tools-open', { region: 'content' });
    });
    await s.part('menus', async () => {
      await pressCss(d, `${VIEW} [data-cv-chat-more]`);
      await see(d, 'Archive');
      await s.shot('chat-header-menu', { region: false });
      await closeMenu(d, 'Archive');
      await press(d, 'Message actions', { scope: VIEW });
      await see(d, 'Rewind to here');
      await s.shot('chat-message-menu', { region: false });
      await press(d, 'Rewind to here', { scope: 'body' });
      await see(d, 'Rewind to before this message?');
      await gone(d, 'Checking');
      await s.shot('chat-rewind');
      await closeDialog(d);
      await pressCss(d, `${VIEW} [data-cv-chat-title]`);
      await see(d, 'Rename chat');
      await s.shot('chat-rename');
      await closeDialog(d);
    });
    await s.part('narrow', async () => {
      await sizeWindow(d, NARROW);
      await toTheEnd(d);
      await s.shot('chat-narrow', { region: 'window' });
      await sizeWindow(d, WIDE);
    });
  },
});
