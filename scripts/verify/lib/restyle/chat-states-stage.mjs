// Puts a made-up chat and its questions into the running app: the page's stores for the chat, the
// main process's approval events for the questions, as the real ones arrive. Any area or one-off
// script can use these after openAcme and openTab(d, CHAT).

import { mainEval } from '../ui.mjs';
import { seeElement, until } from './steps.mjs';

export const VIEW = '[data-cv-chat]:not([data-cv-terminal-chat])';
export const CARD = `${VIEW} [data-cv-chat-question]`;

/** Two frames and a moment: what a store change drew is on screen and its effects have run. */
export const drawn = (d) => d.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))));

/**
 * Shows `state` in the Chat tab. `chatId` null is a new chat. Everything else is optional: `messages`,
 * `transcript` (other fields of the transcript), `pending`, `sendError`, `paused`, `saving`.
 */
export async function showChat(d, state) {
  await d.page.evaluate(async (s) => {
    const [{ useChatStore }, { newTranscript }] = await Promise.all([import('/src/stores/chatStore.ts'), import('/src/lib/chatEvents.ts')]);
    const fresh = newTranscript(s.provider ?? 'claude', null, 'ask_for_changes');
    useChatStore.setState((now) => ({
      chatId: s.chatId ?? null,
      transcript: { ...fresh, signIn: 'Claude subscription', messages: s.messages ?? [], ...s.transcript },
      pending: s.pending ?? null,
      sendError: s.sendError ?? null,
      paused: s.paused ?? null,
      saving: s.saving ?? { status: 'saved', damaged: 0 },
      context: null,
      refill: s.draftText ? { text: s.draftText, key: (now.refill?.key ?? 0) + 1 } : null,
      providerCarried: false,
      draft: now.draft + 1,
    }));
  }, state);
  await drawn(d);
}

const sendEvent = (d, channel, payload) => mainEval(d, ({ BrowserWindow }, [name, value]) => {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(name, value);
  return true;
}, [channel, payload], { label: channel });

/** Asks `question` as the main process would. With `chat` it waits in that chat, without it in a dialog. */
export async function ask(d, question) {
  await sendEvent(d, 'mcp:approval_request', question);
  await seeElement(d, question.chat ? `[data-cv-chat-question="${question.request_id}"]` : '[data-dialog-content]');
}

/** Takes the question away, as an answer given elsewhere does. */
export async function answered(d, question) {
  await sendEvent(d, 'mcp:approval_resolved', { request_id: question.request_id });
  await until(d, (id) => !document.querySelector(`[data-cv-chat-question="${id}"]`) && !document.querySelector('[data-dialog-content]'), question.request_id, 'the question is gone');
}

/** Moves the chat's scrolling box: to 'top', 'bottom', on by a screenful ('next'), or to an element of the chat. False when it did not move. */
function move(d, to, css = null) {
  return d.page.evaluate(([view, where, part]) => {
    let box = document.querySelector(`${view} [data-cv-chat-transcript], ${view} [data-cv-chat-start]`);
    while (box && !(box.scrollHeight > box.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (!box) return false;
    const before = box.scrollTop;
    if (where === 'top') box.scrollTop = 0;
    else if (where === 'bottom') box.scrollTop = box.scrollHeight;
    else if (where === 'next') box.scrollTop += box.clientHeight - 64;
    else box.scrollTop += document.querySelector(`${view} ${part}`).getBoundingClientRect().top - box.getBoundingClientRect().top - 16;
    return Math.abs(box.scrollTop - before) > 1;
  }, [VIEW, to, css]);
}

async function scroll(d, to, css) {
  const moved = await move(d, to, css);
  await drawn(d);
  return moved;
}

export const toTop = (d) => scroll(d, 'top');
export const toBottom = (d) => scroll(d, 'bottom');
/** Scrolls on by a screenful less a little overlap; false at the end. */
export const nextScreen = (d) => scroll(d, 'next');

/** Brings the first element matching `css` in the chat near the top of its box. */
export async function scrollToPart(d, css) {
  await seeElement(d, `${VIEW} ${css}`);
  await scroll(d, 'part', css);
}

/** Opens the folded rows matching `css`. */
export async function unfold(d, css) {
  await seeElement(d, `${VIEW} ${css}`);
  await d.page.evaluate((all) => {
    for (const row of document.querySelectorAll(all)) row.open = true;
  }, `${VIEW} ${css}`);
  await drawn(d);
}

/** A long chat draws its newest part only; this asks for all of it. */
export async function showAll(d) {
  for (let i = 0; i < 5; i++) {
    const asked = await d.page.evaluate((view) => {
      const button = document.querySelector(`${view} [data-cv-chat-earlier] button`);
      button?.click();
      return Boolean(button);
    }, VIEW);
    if (!asked) return;
    await drawn(d);
  }
}

/** The open sessions the chat's session cards read, each with who opened it. */
export async function ownSessions(d, owners) {
  await d.page.evaluate(async (all) => {
    const { useOpenSessionsStore } = await import('/src/stores/openSessionsStore.ts');
    useOpenSessionsStore.setState((s) => ({
      sessions: s.sessions.map((x) => (all[x.sessionId] ? { ...x, ...all[x.sessionId] } : x)),
    }));
  }, owners);
  await drawn(d);
}

/** Adds a session only the card store knows (`session`), or takes it away again (null with its id). */
export async function fakeSession(d, id, session) {
  await d.page.evaluate(async ([sessionId, value]) => {
    const { useOpenSessionsStore } = await import('/src/stores/openSessionsStore.ts');
    useOpenSessionsStore.setState((s) => ({
      sessions: [...s.sessions.filter((x) => x.sessionId !== sessionId), ...(value ? [{ sessionId, ...value }] : [])],
    }));
  }, [id, session]);
  await drawn(d);
}

/**
 * Lets the area change what the install check answers: `providers(d, 'missing' | 'signed-out' | null)`.
 * The real answer is changed, so the rest of it stays as the app makes it.
 */
export async function providers(d, state) {
  await mainEval(d, ({ ipcMain }, wanted) => {
    globalThis.__cvProviderState = wanted;
    if (globalThis.__cvProviderWrapped) return true;
    globalThis.__cvProviderWrapped = true;
    const real = ipcMain._invokeHandlers.get('provider_status');
    ipcMain.removeHandler('provider_status');
    ipcMain.handle('provider_status', async (...args) => {
      const answer = await real(...args);
      const now = globalThis.__cvProviderState;
      if (!now) return answer;
      const claude = now === 'missing'
        ? { judgement: 'missing', path: null, version: null, help: 'Conduit did not find Claude Code on this computer. Install it, then check again.', chatStart: { allowed: false, message: 'Claude Code is not installed.' } }
        : { signIn: { state: 'signed-out' }, help: 'Open a terminal, run claude, then type /login.' };
      return { ...answer, 'claude-code': { ...answer['claude-code'], ...claude } };
    });
    return true;
  }, state, { label: 'provider status' });
  await d.page.evaluate(async () => {
    const { useProviderStatusStore } = await import('/src/stores/providerStatusStore.ts');
    await useProviderStatusStore.getState().check('claude');
  });
  await drawn(d);
}
