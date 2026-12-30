// What a chat can show, beyond the one plain conversation of the chats area: every kind of message,
// every question, and the edges. The chats are made up and put into the app's own stores
// (chat-states-data.mjs, chat-states-stage.mjs), so no provider runs. CV_CHAT_EXTRA names a JSON file
// of further stops, [{name, chatId, messages, ...}], see showChat.

import fs from 'node:fs';
import { area } from '../area.mjs';
import { settle } from '../camera.mjs';
import { agent, busyChat, everyMessage, numbered, QUESTIONS, say, shortChat, tool, user } from '../chat-states-data.mjs';
import { answered, ask, CARD, drawn, fakeSession, nextScreen, ownSessions, providers, scrollToPart, showAll, showChat, toBottom, toTop, unfold, VIEW } from '../chat-states-stage.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { NARROW, WIDE, openAcme, sizeWindow } from '../stage.mjs';
import { CHAT, gone, openSsh, openTab, press, pressCss, see, seeElement, until } from '../steps.mjs';
import { sleep } from '../../ui.mjs';

const CHAT_ID = 'chat-states-main';
const PANE_WIDTH = 400;
const MOST_SCREENS = 14;
const DIALOG_AGENT = 'Claude Desktop';
const LONG_TITLE = 'Find out why the shop checkout takes ten seconds for long-standing customers after the Friday release';

const extraStops = () => (process.env.CV_CHAT_EXTRA ? JSON.parse(fs.readFileSync(process.env.CV_CHAT_EXTRA, 'utf8')) : []);
const shot = (s, name, region = 'content') => s.shot(name, { region });

/** The whole chat as screenfuls, from the top: `name`, `name-2`, ... */
async function screens(s, name) {
  await toTop(s.d);
  for (let n = 1; n <= MOST_SCREENS; n++) {
    await shot(s, n === 1 ? name : `${name}-${n}`);
    if (!(await nextScreen(s.d))) return;
  }
}

/** Real sessions for the cards to show, and who opened each as the chat sees it. */
async function openCardSessions(s, ids) {
  const agentSession = await openSsh(s.ctx, s.d, ids.db, SHELLS.db, ADDRESS.db);
  const youSession = await openSsh(s.ctx, s.d, ids.web, SHELLS.web, ADDRESS.web);
  const manualSession = await openSsh(s.ctx, s.d, ids.api, { ...SHELLS.web, host: 'api-01' }, ADDRESS.api);
  await openTab(s.d, CHAT);
  return { agent: agentSession, you: youSession, manual: manualSession, closed: 'chat-states-closed' };
}

async function setOwners(d, sessions, chatId) {
  const byChat = { kind: 'chat', chatId, name: 'The shop feels slow today' };
  await ownSessions(d, {
    [sessions.agent]: { openedBy: byChat, takenOver: false },
    [sessions.you]: { openedBy: byChat, takenOver: true },
    [sessions.manual]: { openedBy: { kind: 'manual' }, takenOver: false },
  });
}

/**
 * A closed card keeps the name it was last seen with, so it is seen open before it goes. Opened by an outside
 * agent: a chat's own session would get a tab of its own beside the chat.
 */
async function closeOneCard(d, sessions) {
  await fakeSession(d, sessions.closed, { name: 'lb-01', connectionType: 'ssh', vault: null, entryId: null, openedBy: { kind: 'external_agent', name: 'Claude' }, takenOver: false });
  await see(d, 'lb-01', { scope: `${VIEW} [data-cv-session-card-id="${sessions.closed}"]` });
  await fakeSession(d, sessions.closed, null);
}

async function messageStops(s, sessions) {
  const { d } = s;
  const messages = await everyMessage(sessions);
  const open = async (more = {}) => {
    await showChat(d, { chatId: CHAT_ID, messages, ...more });
    await showAll(d);
    await setOwners(d, sessions, CHAT_ID);
    await closeOneCard(d, sessions);
  };
  await s.part('messages', async () => {
    await open();
    await screens(s, 'messages');
  });
  await s.part('thinking open', async () => {
    await open();
    await unfold(d, '[data-cv-chat-thinking]');
    await scrollToPart(d, '[data-cv-chat-thinking]');
    await shot(s, 'thinking-open');
  });
  await s.part('tools open', async () => {
    await open();
    await unfold(d, 'details[data-cv-chat-tool="error"]');
    await unfold(d, 'details[data-cv-chat-tool="cut_off"]');
    await scrollToPart(d, 'details[data-cv-chat-tool="error"]');
    await shot(s, 'tools-open');
    await toTop(d);
    await unfold(d, 'details[data-cv-chat-tool="done"]');
    await scrollToPart(d, 'details[data-cv-chat-tool="done"]');
    await shot(s, 'tools-open-done');
  });
  await s.part('sessions', async () => {
    await open();
    await scrollToPart(d, '[data-cv-session-card]');
    await shot(s, 'session-cards');
  });
  await s.part('memory and notes', async () => {
    await open();
    await scrollToPart(d, '[data-cv-chat-receipt]');
    await shot(s, 'receipts-and-memory');
    await unfold(d, '[data-cv-chat-error-details]');
    await toBottom(d);
    await shot(s, 'error-details-open');
  });
  await s.part('hidden part', async () => {
    await open();
    await scrollToPart(d, '[data-cv-chat-part]');
    await shot(s, 'hidden-part');
    await press(d, 'Show hidden part', { scope: VIEW });
    await seeElement(d, `${VIEW} [data-cv-chat-hidden]`);
    await scrollToPart(d, '[data-cv-chat-part]');
    await shot(s, 'hidden-part-open');
  });
}

/** Each question as a card at the end of a chat, and as the dialog an external agent gets. */
async function questionStops(s) {
  const { d } = s;
  const inChat = (chatId) => ({ chatId, messages: shortChat(), transcript: { running: true } });
  for (const [name, question] of Object.entries(QUESTIONS)) {
    await s.part(`ask ${name}`, async () => {
      const chatId = `chat-states-ask-${name}`;
      const asked = { ...question, chat: { id: chatId, name: 'The shop feels slow today' } };
      await showChat(d, inChat(chatId));
      await ask(d, asked);
      await toBottom(d);
      await shot(s, `ask-${name}`);
      await answered(d, asked);
    });
    await s.part(`dialog ${name}`, async () => {
      const { chat: _chat, mode: _mode, ...outside } = question;
      const asked = { ...outside, request_id: `${question.request_id}-dialog`, agent_name: DIALOG_AGENT, self_declared: true };
      await showChat(d, { chatId: 'chat-states-outside', messages: shortChat() });
      await ask(d, asked);
      await shot(s, `dialog-${name}`, 'dialog');
      await answered(d, asked);
    });
  }
  await s.part('ask on its row', async () => {
    const chatId = 'chat-states-row';
    const asked = { ...QUESTIONS.command, request_id: 'q-row', chat: { id: chatId, name: 'The shop feels slow today' }, tool_call_id: 'row-1' };
    await showChat(d, { chatId, messages: shortChat(tool('row-1', 'terminal_execute', { command: 'sudo systemctl restart nginx' }, 'running')), transcript: { running: true } });
    await ask(d, asked);
    await toBottom(d);
    await shot(s, 'ask-on-row');
    await press(d, 'Deny', { scope: CARD });
    await seeElement(d, `${CARD} input[aria-label="Note for the agent"]`);
    await toBottom(d);
    await shot(s, 'ask-denying');
    await answered(d, asked);
  });
}

const PAUSED = Object.freeze({
  questions: [{ id: 'p1', tool: 'terminal_execute', input: {}, kind: 'normal', vault: { id: 'chat-states-vault', name: 'Acme Infrastructure' }, detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'sudo systemctl restart nginx' } }],
  sessions: [{ id: 'gone-1', name: 'web-01' }],
});
const LOCKED = Object.freeze({ ...PAUSED, lock: { vault: { id: 'chat-states-locked', name: 'Acme Infrastructure', kind: 'personal', path: null }, cause: 'locked' } });

const signedOutNote = { role: 'note', tone: 'error', text: 'Claude Code is signed out. Open a terminal, run claude, then type /login.', detail: 'Invalid authentication credentials. Please run /login.' };

/** The states of one chat that are not messages or questions: [stop name, what showChat gets]. */
const EDGES = [
  ['working', { messages: shortChat(tool('e1', 'terminal_execute', { command: 'tail -n 200 /var/log/nginx/access.log' }, 'running')), transcript: { running: true } }],
  ['paused-locked-vault', { messages: shortChat(), paused: LOCKED, transcript: { ended: true, continuable: true } }],
  ['paused-closed', { messages: shortChat(), paused: PAUSED, transcript: { ended: true, continuable: true } }],
  ['ended', { messages: shortChat(say('The index is in place and checkout answers in 40 ms.')), transcript: { ended: true } }],
  ['ended-continue', { messages: shortChat(say('The index is in place.')), transcript: { ended: true, continuable: true } }],
  ['sign-in-gone', { messages: numbered([user('Check the backups.'), agent(say('I will look at last night.')), signedOutNote]), transcript: { ended: true, continuable: true } }],
  ['saved-unreadable', { chatId: null, saving: { status: 'unreadable', damaged: 0 } }],
  ['saved-damaged', { messages: shortChat(), saving: { status: 'saved', damaged: 2 } }],
  ['not-saved', { chatId: null, saving: { status: 'not_saved', damaged: 0 } }],
  ['send-failed', { messages: shortChat(), sendError: 'Conduit could not send your message.\n\nDetails: connect ECONNREFUSED 127.0.0.1:8080', draftText: 'And what about api-01?' }],
  ['full-auto', { messages: shortChat(), transcript: { approvalMode: 'full_auto' } }],
  ['full-auto-new', { chatId: null, transcript: { approvalMode: 'full_auto' } }],
];

const allowFullAuto = (d, allowed) => d.page.evaluate(async (on) => {
  const { useSettingsStore } = await import('/src/stores/settingsStore.ts');
  useSettingsStore.setState({ fullAutoAllowed: on });
}, allowed);

/** Waits until the start view of a new chat shows, with what the install check found. */
const startView = (d) => seeElement(d, `${VIEW} [data-cv-chat-start]`);

async function edgeStops(s) {
  const { d } = s;
  for (const [name, state] of EDGES) {
    await s.part(name, async () => {
      await allowFullAuto(d, name.startsWith('full-auto'));
      await showChat(d, { chatId: `chat-states-${name}`, ...state });
      await toBottom(d);
      await shot(s, name);
    });
  }
  await allowFullAuto(d, false);
  for (const [name, wanted] of [['no-claude', 'missing'], ['signed-out-new', 'signed-out']]) {
    await s.part(name, async () => {
      await showChat(d, { chatId: null });
      await providers(d, wanted);
      await startView(d);
      await seeElement(d, `${VIEW} [data-cv-chat-provider-notice]`);
      await shot(s, name);
      await providers(d, null);
    });
  }
  await s.part('long title', async () => {
    const chatId = 'chat-states-long-title';
    await showChat(d, { chatId, messages: shortChat() });
    await d.page.evaluate(async ([id, title]) => {
      const { useChatListStore } = await import('/src/stores/chatListStore.ts');
      const now = Date.now();
      useChatListStore.setState((st) => ({ items: [{ chatId: id, provider: 'claude', title, createdAt: now, updatedAt: now, pinned: false, archived: false, live: true, running: false, paused: false }, ...st.items] }));
    }, [chatId, LONG_TITLE]);
    await drawn(d);
    await shot(s, 'long-title', 'window');
    await d.page.evaluate(async (id) => {
      const { useChatListStore } = await import('/src/stores/chatListStore.ts');
      useChatListStore.setState((st) => ({ items: st.items.filter((i) => i.chatId !== id) }));
    }, chatId);
  });
  await s.part('reach picker', async () => {
    await showChat(d, { chatId: 'chat-states-reach', messages: shortChat() });
    await pressCss(d, `${VIEW} [data-cv-chat-reach]`);
    await seeElement(d, '[data-cv-chat-reach-picker]');
    await shot(s, 'reach-open', 'window');
    await d.page.keyboard.press('Escape');
    await until(d, () => !document.querySelector('[data-cv-chat-reach-picker]'), null, 'the reach picker is closed');
  });
  await s.part('effort menu', async () => {
    await showChat(d, { chatId: 'chat-states-effort', messages: shortChat() });
    await pressCss(d, `${VIEW} [data-cv-chat-model]`);
    await seeElement(d, '[data-cv-chat-model-menu]');
    // The submenu is placed beside the menu as it stands, so the menu has to be done growing.
    await settle(d.page, d.name);
    await pressCss(d, '[data-cv-chat-flyout="effort"]');
    await seeElement(d, '[data-cv-chat-flyout-panel="effort"]');
    await shot(s, 'effort-menu', 'window');
    await d.page.keyboard.press('Escape');
    await d.page.keyboard.press('Escape');
  });
  await s.part('terminal chat', async () => {
    await showChat(d, { chatId: null });
    const pane = await d.page.evaluate(async () => {
      const { useTerminalChatStore } = await import('/src/stores/terminalChatStore.ts');
      useTerminalChatStore.getState().start('claude');
      return useTerminalChatStore.getState().openId;
    });
    await until(d, (id) => {
      const session = document.querySelector(`[data-agent-pane="${id}"]`)?.getAttribute('data-agent-session');
      return Boolean(session) && (globalThis.__cvPrinted?.[session] ?? '').length > 0;
    }, pane, 'the terminal chat prints', { timeoutMs: 30_000 });
    await sleep(500);
    await shot(s, 'terminal-chat');
    await pressCss(d, '[data-cv-terminal-chat-strip] summary');
    await shot(s, 'terminal-chat-what-differs');
    await d.page.evaluate(async (id) => {
      const { useTerminalChatStore } = await import('/src/stores/terminalChatStore.ts');
      useTerminalChatStore.getState().close(id);
    }, pane);
    await gone(d, 'Terminal chat', { scope: '[data-content-area]' });
  });
}

/** The busy chat beside its session in a column PANE_WIDTH wide, then alone in a narrow window. */
async function narrowStops(s, sessions) {
  const { d } = s;
  const chatId = 'chat-states-busy';
  const question = { ...QUESTIONS.command, request_id: 'q-busy', chat: { id: chatId, name: 'The shop feels slow today' } };
  await s.part('beside a session', async () => {
    await showChat(d, { chatId, messages: busyChat(sessions.agent), transcript: { running: true } });
    await setOwners(d, sessions, chatId);
    await d.page.evaluate(async ([id, sessionId]) => {
      const [{ useSessionStore }, { showChatSession }] = await Promise.all([import('/src/stores/sessionStore.ts'), import('/src/lib/showSession.ts')]);
      useSessionStore.setState((st) => ({ sessions: st.sessions.map((x) => (x.id === sessionId ? { ...x, chatId: id } : x)) }));
      showChatSession(id, sessionId);
    }, [chatId, sessions.agent]);
    await seeElement(d, '[data-cv-chat-layout="side-by-side"]');
    await d.page.evaluate(async (width) => {
      const { useChatSessionTabsStore } = await import('/src/stores/chatSessionTabsStore.ts');
      const layout = document.querySelector('[data-cv-chat-layout]').getBoundingClientRect().width;
      useChatSessionTabsStore.getState().setChatShare(width / layout);
    }, PANE_WIDTH);
    await drawn(d);
    const wide = await d.page.evaluate(() => Math.round(document.querySelector('[data-cv-chat-column]').getBoundingClientRect().width));
    s.rule('beside-400', Math.abs(wide - PANE_WIDTH) <= 2, `the chat column is ${wide}px, not ${PANE_WIDTH}px`);
    await ask(d, question);
    await toBottom(d);
    await shot(s, 'beside-400', 'window');
    await toTop(d);
    await shot(s, 'beside-400-top', 'window');
  });
  await s.part('narrow window', async () => {
    await sizeWindow(d, NARROW);
    await seeElement(d, '[data-cv-chat-layout="one-at-a-time"]');
    await pressCss(d, '[data-cv-chat-layout] [role="tab"]');
    await drawn(d);
    await toBottom(d);
    await shot(s, 'narrow-860', 'window');
    await toTop(d);
    await shot(s, 'narrow-860-top', 'window');
    await answered(d, question);
    await sizeWindow(d, WIDE);
  });
}

export default area({
  id: 'chat-states',
  title: 'What a chat can show: every message and question, and its edges',
  device: 'rcst',
  async run(s) {
    const { d } = s;
    const { ids } = await openAcme(d);
    await openTab(d, CHAT);
    await see(d, 'Chat with Claude');
    const sessions = await openCardSessions(s, ids);
    await messageStops(s, sessions);
    await questionStops(s);
    await edgeStops(s);
    for (const extra of extraStops()) {
      await s.part(extra.name, async () => {
        await showChat(d, extra);
        await toBottom(d);
        await s.shot(extra.name, { region: 'content', added: true });
      });
    }
    await narrowStops(s, sessions);
  },
});
