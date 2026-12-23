// The window stays quick beside a busy session nobody sees, and a long chat stays where the user left it.
// The user answers a question in the chat; the agent goes on and prints into a shell out of sight, in a tab
// too narrow to show both, while the reply streams and the user types and scrolls. The long reply comes
// from the main process on the provider's own event channel, so words arrive for as long as a check needs.

import { vaultAt } from './scenario-helpers.mjs';
import { connectChatServer } from './mcp.mjs';
import { selectChatMode } from './ui-forms.mjs';
import { sizeWindow } from './chat-list-resize-scenario.mjs';
import { withStores } from './restyle-data.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const TRANSCRIPT = `${CHAT} [data-cv-chat-transcript]`;
const TOOL_ROW = `${CHAT} details[data-cv-chat-tool]`;
const JUMP = `${CHAT} [data-cv-chat-jump]`;
const EARLIER = `${CHAT} [data-cv-chat-earlier]`;
const NEW_CHAT = `${CHAT} button[aria-label="New chat"]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const QUESTION_CARD = `${CHAT} [data-cv-chat-question-card]`;
const SIDE_BY_SIDE = '[data-cv-chat-layout="side-by-side"]';
const CHAT_ROW = '[data-cv-chat-list] [data-cv-chat-row]';

const TOOL_CALLS = 200;
/** The most blocks of a chat drawn when it opens. */
const NEWEST_BLOCKS = 60;
/** The most terminals the app draws with the graphics card at once. */
const GRAPHICS_CARD_PLACES = 8;
const LINES = 400;
const ANSWER_WITHIN_MS = 100;
const PRINT = `for i in $(seq 1 ${LINES}); do echo "line $i of ${LINES}: the quick brown fox jumps over the lazy dog 0123456789"; done`;
const PRINT_BOLD = `for i in $(seq 1 ${LINES}); do printf '\\033[1mline %s of ${LINES}:\\033[0m \\033[1;32mthe quick brown fox jumps over the lazy dog\\033[0m\\n' "$i"; done`;
const LAST_LINE = `line ${LINES} of ${LINES}:`;
const WORD_GAP_MS = 25;
/** Longer than the browser takes to move the chat for one turn of the wheel. */
const WHEEL_SETTLES_MS = 300;
const SLOW_STEPS = 12;
const READ_UP_STEP = 400;
/** Further than any chat here is long, so one turn of the wheel ends at the very top or bottom. */
const ALL_THE_WAY = 100_000;
const SWITCHES = 3;

const session = (id) => `[data-cv-chat-session="${id}"]`;
const subtab = (id) => `[data-cv-chat-subtab="${id}"]`;
const subtabButton = (id) => `${subtab(id)} > button:first-child`;

function chatStatus(device) {
  return device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status') ?? null, CHAT);
}

async function openChatWithAgent(ctx, name, password) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'], claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice(name, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, name), password);
  await sizeWindow(ctx, device, 1100, 800);
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await selectChatMode(device, 'full_auto');
  await ctx.ui.typeInto(device, MESSAGE_BOX, 'Remember the word APPLE. Reply ok.');
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(async () => (await ctx.ui.exists(device, `${CHAT} [data-cv-chat-agent]`)) && (await chatStatus(device)) === 'ready', { label: 'the chat reply' });
  const [init] = standIns.claude.state().log.filter((l) => l.kind === 'init');
  const agent = await connectChatServer(device, init.mcpServersWithEnv.conduit);
  const chatId = await ctx.ui.waitFor(() => device.page.evaluate((css) => document.querySelector(css)?.getAttribute('data-cv-chat-row'), CHAT_ROW), { label: 'the chat\'s row in the list' });
  return { ctx, device, agent, chatId };
}

const text = (words) => ({ type: 'text_delta', text: words });

function sendEvents({ ctx, device, chatId }, events, gapMs = 0) {
  return ctx.ui.mainEval(device, async ({ BrowserWindow }, s) => {
    const { webContents } = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('.html'));
    for (const event of s.events) {
      webContents.send('chat:event', { chatId: s.chatId, event });
      if (s.gapMs > 0) await new Promise((r) => setTimeout(r, s.gapMs));
    }
  }, { chatId, events, gapMs }, { label: 'send chat events' });
}

function waitForWords({ ctx, device }, words) {
  return ctx.ui.waitFor(() => device.page.evaluate((s) => document.querySelector(s.css).textContent.includes(s.words), { css: TRANSCRIPT, words }), { label: `"${words}" in the chat` });
}

/** The running reply gets more words, a few lines in all; done once the chat holds the last of them. */
async function streamWords(chat, end, count = 40) {
  const words = Array.from({ length: count }, (_, i) => text(`and then word ${i} of some more words `));
  await sendEvents(chat, [...words, text(`${end}.\n\n`)], WORD_GAP_MS);
  await waitForWords(chat, `${end}.`);
}

async function startLongReply(chat) {
  const steps = Array.from({ length: TOOL_CALLS }, (_, i) => [
    text(`I checked **web-${i}** and its logs in \`/var/log/nginx\`, then compared them with the last good copy.\n\n- first thing\n- second thing\n\n`),
    { type: 'tool_call', id: `long-${i}`, name: 'mcp__conduit__terminal_execute', input: { command: `tail -n 200 /var/log/nginx/${i}.log` } },
    { type: 'tool_result', id: `long-${i}`, output: 'upstream timed out while connecting\n'.repeat(40), isError: false },
  ]);
  await sendEvents(chat, [{ type: 'user_message', text: 'Check every web server.' }, ...steps.flat(), text('All of them are checked.\n\n')]);
  await waitForWords(chat, 'All of them are checked.');
}

const watches = new WeakMap();

/** Traced over the DevTools protocol, which gives JSON events; `contentTracing` writes only Perfetto protobuf. */
async function startWatch({ device }) {
  const session = await device.page.context().newCDPSession(device.page);
  const events = [];
  session.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  await session.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['toplevel'] } });
  watches.set(device, { session, events });
}

/**
 * The longest the window was at work without a break since `startWatch`, in ms: until such a piece of work
 * ends it answers nothing. Counted in the thread's own processor time, so a wait for a busy computer is not
 * taken for work; `onTheClock` is the same with those waits. Two more frames count too, for the last drawing.
 */
async function stopWatch({ ctx, device }) {
  await device.page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  });
  const { session, events: traceEvents } = watches.get(device);
  const complete = new Promise((resolve) => session.once('Tracing.tracingComplete', resolve));
  await session.send('Tracing.end');
  await complete;
  await session.detach();
  const pid = await ctx.ui.mainEval(device, ({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('.html')).webContents.getOSProcessId(), undefined, { label: 'the window\'s process' });
  const main = traceEvents.find((e) => e.name === 'thread_name' && e.pid === pid && e.args.name === 'CrRendererMain');
  const work = traceEvents.filter((e) => e.tdur > 0 && e.pid === pid && e.tid === main?.tid);
  ctx.check(work.length > 0, 'the window was watched');
  const longest = (key) => Math.round(work.reduce((most, e) => Math.max(most, e[key]), 0) / 1000);
  return { atWork: longest('tdur'), onTheClock: longest('dur') };
}

/** How a session is drawn, by the graphics card or not, and the end of what its view holds. */
function sessionView(device, id) {
  return device.page.evaluate(async ({ css, sessionId }) => {
    const { terminalScreenLines } = await import('/src/components/sessions/TerminalView.tsx');
    const box = document.querySelector(css);
    return {
      shown: !!box && box.getClientRects().length > 0,
      attached: !!box?.querySelector('.xterm'),
      onGraphicsCard: [...(box?.querySelectorAll('canvas') ?? [])].some((c) => c.getContext('webgl2')?.isContextLost() === false),
      text: (terminalScreenLines(sessionId, 5) ?? []).join('\n'),
    };
  }, { css: session(id), sessionId: id });
}

async function openShell({ ctx, device, agent }) {
  const { session_id: id } = await agent.callTool('local_shell_create', {});
  await ctx.ui.waitFor(async () => (await device.page.$(session(id))) !== null, { label: 'the shell the chat\'s agent opened' });
  return id;
}

async function showShell({ ctx, device }, id) {
  await ctx.ui.clickSelector(device, subtabButton(id));
  await ctx.ui.waitFor(async () => (await sessionView(device, id)).attached && !(await ctx.ui.exists(device, TRANSCRIPT)), { label: 'the shell in place of the chat' });
}

async function showChat({ ctx, device }) {
  await ctx.ui.clickSelector(device, subtab('chat'));
  await ctx.ui.waitFor(() => ctx.ui.exists(device, TRANSCRIPT), { label: 'the chat shown again' });
}

/** The user opens a terminal of their own, which comes to the front in its own tab. */
async function openOwnTerminal({ ctx, device }) {
  const id = await withStores(device, (_, s) => s.session.getState().createLocalShell(), null, { label: 'open a terminal' });
  await ctx.ui.waitFor(() => device.page.evaluate((tab) => {
    const shown = [...document.querySelectorAll('.xterm')].find((el) => el.getClientRects().length > 0);
    return document.querySelector(tab) !== null && [...(shown?.querySelectorAll('canvas') ?? [])].some((c) => c.getContext('webgl2')?.isContextLost() === false);
  }, `[data-tabbar] [data-cv-tab="${id}"][data-active]`), { label: 'the user\'s terminal drawn by the graphics card' });
}

/** A shell of the agent's that the user saw once, and that lost its place on the graphics card to terminals shown after it. */
async function shellPastTheLimit(chat) {
  const { ctx, device } = chat;
  const id = await openShell(chat);
  await showShell(chat, id);
  await ctx.ui.waitFor(async () => (await sessionView(device, id)).onGraphicsCard, { label: 'the shell drawn by the graphics card' });
  await showChat(chat);
  for (let i = 0; i < GRAPHICS_CARD_PLACES; i++) await openOwnTerminal(chat);
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await ctx.ui.waitFor(() => ctx.ui.exists(device, TRANSCRIPT), { label: 'the chat in front of the user\'s terminals' });
  await ctx.ui.waitFor(async () => !(await sessionView(device, id)).onGraphicsCard, { label: 'the agent\'s shell to give its place on the graphics card up' });
  return id;
}

/** A shell of the agent's that lost the graphics card while the user looked at it, so it is drawn without one from then on. */
async function shellWithoutGraphicsCard(chat) {
  const { ctx, device } = chat;
  const id = await openShell(chat);
  await showShell(chat, id);
  await ctx.ui.waitFor(async () => (await sessionView(device, id)).onGraphicsCard, { label: 'the shell drawn by the graphics card' });
  await device.page.evaluate((css) => {
    for (const canvas of document.querySelectorAll(`${css} canvas`)) canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  }, session(id));
  await ctx.ui.waitFor(async () => (await device.page.$(`${session(id)} .xterm-rows`)) !== null, { label: 'the shell drawn without the graphics card' });
  await showChat(chat);
  return id;
}

/** The agent's call asks in the chat and waits; the user allows it there. */
async function allowInChat({ ctx, device }, call) {
  const running = call();
  running.catch(() => {});
  await ctx.ui.waitFor(() => ctx.ui.exists(device, QUESTION_CARD), { label: 'the question in the chat' });
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  return running;
}

async function typeAndScroll(chat, note) {
  const { ctx, device } = chat;
  await device.page.focus(MESSAGE_BOX);
  await device.page.keyboard.type(note, { delay: 40 });
  await wheel(chat, -300);
  await wheel(chat, 2000);
  ctx.check((await device.page.inputValue(MESSAGE_BOX)).endsWith(note), 'the message box took every key');
}

async function busyShellOutOfSight(chat, id, kind, command = PRINT) {
  const { ctx, device, agent } = chat;
  ctx.checkEqual((await sessionView(device, id)).shown, false, `the shell ${kind} is out of sight behind the chat`);

  await startWatch(chat);
  await Promise.all([
    allowInChat(chat, () => agent.callTool('terminal_execute', { connection_id: id, command })),
    streamWords(chat, `said while the shell ${kind} printed`, 60),
    typeAndScroll(chat, `typed beside the shell ${kind}. `),
  ]);
  await ctx.ui.waitFor(async () => (await sessionView(device, id)).text.includes(LAST_LINE), { label: 'the last line in the hidden shell\'s view' });
  const longest = await stopWatch(chat);
  ctx.step(`while the shell ${kind} printed ${LINES} lines the window was at work for at most ${longest.atWork} ms at a time (${longest.onTheClock} ms on the clock)`);
  return { kind, ...longest };
}

function checkAnswered({ ctx }, { kind, atWork }) {
  ctx.check(atWork <= ANSWER_WITHIN_MS, `while the shell ${kind} printed ${LINES} lines out of sight the window answered within ${ANSWER_WITHIN_MS} ms: its longest work without a break took ${atWork} ms`);
}

/** Where the chat is scrolled to, how far it is from its end, and how wide it is. */
function placeOf(device) {
  return device.page.evaluate((css) => {
    const el = document.querySelector(css).parentElement;
    return { top: Math.round(el.scrollTop), left: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight), width: el.clientWidth };
  }, TRANSCRIPT);
}

async function wheel({ ctx, device }, dy, settleMs = WHEEL_SETTLES_MS) {
  const at = await device.page.evaluate((css) => {
    const box = document.querySelector(css).parentElement.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }, TRANSCRIPT);
  await device.page.mouse.move(at.x, at.y);
  await device.page.mouse.wheel(0, dy);
  await ctx.ui.sleep(settleMs);
}

/** The browser rounds positions, so a pixel either way is the same place. */
const samePlace = (a, b) => Math.abs(a - b) <= 1;

function checkAtEnd({ ctx }, place, when) {
  ctx.check(samePlace(place.left, 0), `${when} the chat is at its end: ${JSON.stringify(place)}`);
}

function checkStayed({ ctx }, before, after, when) {
  ctx.check(samePlace(before.top, after.top) && after.left > before.left + 1, `${when} the chat did not move and the new text is below: ${JSON.stringify({ before, after })}`);
}

/** Shows the shell in place of the chat while words arrive, then the chat again. */
async function lookAway(chat, shell, end) {
  await showShell(chat, shell);
  await streamWords(chat, end);
  await showChat(chat);
}

async function keepsItsPlace(chat, shell) {
  const { ctx, device } = chat;
  checkAtEnd(chat, await placeOf(device), 'after a long reply arrived');

  await lookAway(chat, shell, 'said while the user looked at the shell');
  const opened = await sessionView(device, shell);
  ctx.check(opened.attached && opened.text.includes(LAST_LINE), 'shown for the first time, the shell ended with the last line it had printed');
  checkAtEnd(chat, await placeOf(device), 'hidden at its end and shown again after new words,');

  const streaming = streamWords(chat, 'said while the user scrolled up a little', 60);
  await ctx.ui.sleep(WHEEL_SETTLES_MS);
  await wheel(chat, -3);
  const nudged = await placeOf(device);
  await streaming;
  checkStayed(chat, nudged, await placeOf(device), 'scrolled up 3 px while words arrived,');

  await wheel(chat, 2000);
  checkAtEnd(chat, await placeOf(device), 'scrolled down again');
  const slowly = streamWords(chat, 'said while the user scrolled up slowly', 60);
  for (let i = 0; i < SLOW_STEPS; i++) await device.page.mouse.wheel(0, -1);
  await ctx.ui.sleep(WHEEL_SETTLES_MS);
  const crept = await placeOf(device);
  await slowly;
  checkStayed(chat, crept, await placeOf(device), `scrolled up ${SLOW_STEPS} px one at a time while words arrived,`);

  await wheel(chat, -2000);
  const reading = await placeOf(device);
  await lookAway(chat, shell, 'said while the user was away from an older part');
  checkStayed(chat, reading, await placeOf(device), 'scrolled up, hidden and shown again after new words,');

  const jumping = streamWords(chat, 'said during the jump', 80);
  await ctx.ui.clickSelector(device, JUMP);
  await jumping;
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, JUMP)), { label: 'the end of the jump to the latest words' });
  await streamWords(chat, 'said after the jump');
  checkAtEnd(chat, await placeOf(device), 'after a jump to the latest words while more arrived');

  const wide = await placeOf(device);
  await sizeWindow(ctx, device, 1440, 900);
  await ctx.ui.waitFor(() => ctx.ui.exists(device, SIDE_BY_SIDE), { label: 'a shell beside the chat' });
  const beside = await placeOf(device);
  ctx.check(beside.width < wide.width, `the chat got narrower to make room for a shell: ${wide.width} to ${beside.width}px`);
  checkAtEnd(chat, beside, 'made narrower by a session beside it,');
  ctx.step(`the chat kept its place 3 px and ${reading.left} px above its end, and followed at its end while hidden, during a jump and when narrowed from ${wide.width} to ${beside.width}px`);
}

/** The user reads further up when a question arrives, jumps to it, answers it there, and the reply goes on. */
async function followsAfterAnAnswer(chat, shell) {
  const { ctx, device, agent } = chat;
  await wheel(chat, -2000);
  const running = agent.callTool('terminal_execute', { connection_id: shell, command: 'echo allowed after a jump' });
  running.catch(() => {});
  await ctx.ui.waitFor(() => ctx.ui.exists(device, `${JUMP}[data-cv-chat-jump-waiting]`), { label: 'the jump button to say that a question waits' });
  await ctx.ui.clickSelector(device, JUMP);
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, JUMP)), { label: 'the question in view' });
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  await running;
  await streamWords(chat, 'said after the answer', 80);
  checkAtEnd(chat, await placeOf(device), 'after a jump to a question and an answer there, with more words since,');
  ctx.step('the chat followed the reply again once the user answered the question they had jumped to');
}

/** The user goes to a new chat and back, in a tab too narrow for a shell beside it; the long one opens on its newest part, at its end. */
async function opensOnItsNewestPart(chat) {
  const { ctx, device, chatId } = chat;
  const openAgain = async () => {
    await ctx.ui.clickSelector(device, NEW_CHAT);
    await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, TRANSCRIPT)), { label: 'a new chat' });
    await ctx.ui.clickSelector(device, `[data-cv-chat-list] [data-cv-chat-row="${chatId}"]`);
    await ctx.ui.waitFor(() => ctx.ui.exists(device, TRANSCRIPT), { label: 'the long chat again' });
  };
  await sizeWindow(ctx, device, 1100, 800);
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, SIDE_BY_SIDE)), { label: 'the chat alone' });
  await showChat(chat);
  const took = [];
  for (let i = 0; i < SWITCHES; i++) {
    await startWatch(chat);
    await openAgain();
    took.push((await stopWatch(chat)).atWork);
  }
  const [, middle] = took.toSorted((a, b) => a - b);
  ctx.check(middle <= ANSWER_WITHIN_MS, `going to a new chat and back to the long one, the window's longest work without a break took ${took.join(', ')} ms`);
  const drawn = await device.page.evaluate((css) => document.querySelectorAll(`${css} [data-cv-chat-agent] > *`).length, TRANSCRIPT);
  ctx.check(drawn <= NEWEST_BLOCKS && (await ctx.ui.exists(device, EARLIER)), `the long chat opened on its newest part: ${drawn} blocks of more than ${2 * TOOL_CALLS}`);
  checkAtEnd(chat, await placeOf(device), 'opened again');
  ctx.step(`switching away from ${TOOL_CALLS} tool calls and back kept the window at work for at most ${took.join(', ')} ms at a time`);
}

/**
 * Follows the row in the middle of the chat from frame to frame, against how far the user turned the wheel.
 * Rows only come down as the user scrolls up, and never further than the wheel was turned: any other move is a jump.
 */
function watchForJumps(device) {
  return device.page.evaluate((css) => {
    const box = document.querySelector(css).parentElement;
    const middle = () => {
      const { x, y, width, height } = box.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)?.closest(`${css} [data-cv-chat-agent] > *`) ?? null;
    };
    const watch = (globalThis.__jumps = { on: true, frames: 0, worst: 0 });
    let owed = 0;
    let row = null;
    let top = 0;
    const wheeled = (e) => { owed -= e.deltaY; };
    box.addEventListener('wheel', wheeled, { passive: true });
    const look = () => {
      if (row?.isConnected) {
        const moved = row.getBoundingClientRect().top - top;
        watch.frames += 1;
        watch.worst = Math.round(Math.max(watch.worst, -moved, moved - owed));
        owed -= moved;
      }
      row = middle();
      top = row?.getBoundingClientRect().top ?? 0;
      if (watch.on) requestAnimationFrame(look);
      else box.removeEventListener('wheel', wheeled);
    };
    requestAnimationFrame(look);
  }, TRANSCRIPT);
}

function jumpsSeen(device) {
  return device.page.evaluate(() => {
    globalThis.__jumps.on = false;
    return globalThis.__jumps;
  });
}

/** Where the first reply block drawn is, in px below the top of the view; the block stays the same one from call to call. */
function firstBlockAt(device) {
  return device.page.evaluate((css) => {
    const row = (globalThis.__first ??= document.querySelector(`${css} [data-cv-chat-agent] > *`));
    const box = document.querySelector(css).parentElement;
    return { below: Math.round(row.getBoundingClientRect().top - box.getBoundingClientRect().top), fromStart: Math.round(row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop) };
  }, TRANSCRIPT);
}

/** One turn of the wheel to the very top, where the browser itself does not keep the place when something comes above. */
async function flicksToTheTop(chat) {
  const { ctx, device } = chat;
  const before = await firstBlockAt(device);
  await wheel(chat, -ALL_THE_WAY);
  const after = await firstBlockAt(device);
  ctx.check(after.fromStart > before.fromStart, `older messages came above the first one drawn: ${JSON.stringify({ before, after })}`);
  ctx.check(samePlace(after.below, before.fromStart), `they did not move it: it was ${before.fromStart}px and is ${after.below}px below the top of the view`);
}

/** The user reads all the way up while words arrive, and older messages come above without moving a row. */
async function readsUpToTheFirstMessage(chat) {
  const { ctx, device } = chat;
  const streaming = streamWords(chat, 'said while the user read up to the first message', 200);
  await flicksToTheTop(chat);
  await watchForJumps(device);
  let steps = 0;
  while ((await ctx.ui.exists(device, EARLIER)) || (await placeOf(device)).top > 0) {
    ctx.check(steps++ < 200, 'the user reached the first message');
    await wheel(chat, -READ_UP_STEP, 0);
  }
  await ctx.ui.sleep(WHEEL_SETTLES_MS);
  const { frames, worst } = await jumpsSeen(device);
  await streaming;
  const start = await device.page.evaluate((css) => document.querySelector(css).innerText.trim().split('\n')[0], TRANSCRIPT);
  ctx.checkEqual(start, 'Remember the word APPLE. Reply ok.', 'the chat starts with its first message');
  ctx.check(frames > 0 && worst <= 1, `no row jumped as older messages came above it: ${worst} px at worst in ${frames} frames`);
  ctx.step(`the user read up to the first message in ${steps} turns of the wheel, and in ${frames} frames no row jumped (${worst} px at worst)`);
}

async function openRowStaysOpen(chat) {
  const { ctx, device } = chat;
  const openRows = () => device.page.evaluate((css) => [...document.querySelectorAll(css)].flatMap((row, i) => (row.open ? [i] : [])), TOOL_ROW);
  await ctx.ui.clickSelector(device, `${TOOL_ROW} summary`, { index: 2 });
  ctx.checkEqual(await openRows(), [2], 'the user opened the third tool row');
  await sendEvents(chat, [{ type: 'turn_ended', outcome: 'done' }]);
  await ctx.ui.waitFor(async () => (await chatStatus(device)) === 'ready', { label: 'the end of the reply' });
  ctx.checkEqual(await openRows(), [2], 'the row is still open after the reply ended');
  ctx.step('a tool row the user opened stayed open when the reply ended');
}

async function openedRowKeepsItsPlace(chat) {
  const { ctx, device } = chat;
  await sendEvents(chat, [
    { type: 'tool_call', id: 'at-the-end', name: 'mcp__conduit__terminal_execute', input: { command: 'uptime' } },
    { type: 'tool_result', id: 'at-the-end', output: 'load average: 0.10\n'.repeat(40), isError: false },
  ]);
  await ctx.ui.waitFor(() => device.page.evaluate((css) => [...document.querySelectorAll(css)].at(-1).innerText.includes('uptime'), TOOL_ROW), { label: 'the last tool row' });
  await wheel(chat, ALL_THE_WAY);
  checkAtEnd(chat, await placeOf(device), 'before a row opens');
  const rowAtEnd = () => device.page.evaluate((css) => {
    const row = [...document.querySelectorAll(css)].at(-1);
    const { top, bottom } = row.querySelector('summary').getBoundingClientRect();
    return { open: row.open, top: Math.round(top), middle: { x: row.getBoundingClientRect().x + 40, y: (top + bottom) / 2 } };
  }, TOOL_ROW);
  const before = await rowAtEnd();
  await device.page.mouse.click(before.middle.x, before.middle.y);
  await ctx.ui.sleep(WHEEL_SETTLES_MS);
  const after = await rowAtEnd();
  ctx.check(!before.open && after.open, 'the user opened the last tool row');
  ctx.check(Math.abs(after.top - before.top) <= 1, `the row stayed where the user pressed it: ${before.top} px, then ${after.top} px`);
  ctx.check((await placeOf(device)).left > 48, 'the rest of what opened is below');
  await device.page.mouse.click(before.middle.x, before.middle.y);
  ctx.step('a tool row opened at the end of the chat stayed in place');
}

export async function chatStaysFast(ctx, password) {
  const chat = await openChatWithAgent(ctx, 'ch16', password);
  const neverPicked = await openShell(chat);
  const seenOnce = await shellPastTheLimit(chat);
  ctx.checkEqual((await sessionView(chat.device, neverPicked)).attached, false, 'a shell nobody picked was not drawn when the narrow Chat tab came back to the front');
  const withoutCard = await shellWithoutGraphicsCard(chat);
  const neverSeen = await openShell(chat);
  await selectChatMode(chat.device, 'ask');
  await startLongReply(chat);
  const waits = [
    await busyShellOutOfSight(chat, neverSeen, 'never shown'),
    await busyShellOutOfSight(chat, seenOnce, 'shown once and off the graphics card'),
    await busyShellOutOfSight(chat, withoutCard, 'drawn without the graphics card', PRINT_BOLD),
  ];
  for (const wait of waits) checkAnswered(chat, wait);
  ctx.checkEqual((await sessionView(chat.device, neverSeen)).attached, false, 'the shell never shown was not drawn');
  await keepsItsPlace(chat, neverSeen);
  await followsAfterAnAnswer(chat, neverSeen);
  await opensOnItsNewestPart(chat);
  await readsUpToTheFirstMessage(chat);
  await openedRowKeepsItsPlace(chat);
  await openRowStaysOpen(chat);
  await ctx.shot(chat.device, 'long-chat-beside-its-shell');
}
