// @vitest-environment node
// A message that waited while a Claude chat replied is handed to Claude Code as a step of the reply
// ends, on the real Agent SDK with recorded streams: read in the same reply, run after it, or taken
// back by a Stop.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { isSavedEvent, type ChatEvent } from '../chat-events.js';
import { ChatHost, type Handover } from '../chat-host.js';
import { cleanUp, startChat } from './claude-stand-in-chat.js';

afterEach(cleanUp);

const TOOL_PROMPT = 'Call echo once with the text hello. After it returns, reply with only the word DONE.';
const BANANA = 'Also add the word BANANA to your reply.';

/** What the chat host hands over once, and what became of it, in the order the chat says things. */
function oneWaiting(text: string, onGiven: () => void = () => {}) {
  const id = 'b7a1c1de-3c55-4a0e-9f0e-2d6c1f0a9b11';
  const said: string[] = [];
  let given = false;
  const beginHandover = (): Handover | null => {
    if (given) return null;
    given = true;
    queueMicrotask(onGiven);
    return { id, text, read: () => said.push('read'), notRead: () => said.push('notRead'), unsure: () => said.push('unsure') };
  };
  return { id, said, beginHandover };
}

/** The chat with one message waiting, its events told in one list with what became of the message. */
function chatWaiting(tape: string, text: string, onGiven?: (chat: { interrupt(): Promise<void> }) => void) {
  const waiting = oneWaiting(text, () => onGiven?.(started.chat));
  const started = startChat([tape], {
    mode: 'full_auto',
    beginHandover: waiting.beginHandover,
    onEvent: (e: ChatEvent) => {
      if (e.type === 'text_delta') waiting.said.push(e.text);
      if (e.type === 'turn_ended') waiting.said.push(`turn_ended running=${started.chat.running}`);
      if (e.type === 'tool_result' || e.type === 'ended') waiting.said.push(e.type);
    },
  });
  return { ...started, ...waiting };
}

const idsOf = (events: ChatEvent[]) => events.flatMap((e) => (e.type === 'user_message' && e.id ? [e.id] : []));
const sessionOf = (events: ChatEvent[]) => events.flatMap((e) => (e.type === 'conversation' ? [e.id] : [])).at(-1)!;
const launches = (standIn: { state(): { log: Array<{ kind: string }> } }) => standIn.state().log.filter((l) => l.kind === 'launch').length;

describe('a message waiting as a step of the reply ends (provider stand-ins)', () => {
  it('is read in the same reply, which ends once', async () => {
    const { turn, said, standIn } = chatWaiting('waiting-read-mid-reply', BANANA);
    await turn(TOOL_PROMPT);
    expect(said).toEqual(['tool_result', 'read', 'DONE BANANA', 'turn_ended running=false']);
    expect(standIn.state().diverged).toBeNull();
  });

  it('is read when its own turn starts, in a reply that still ends once, when Claude Code neither read it nor gives it back', async () => {
    const { turn, said, standIn } = chatWaiting('waiting-runs-after-reply', '/srv/notes.txt is the file I meant. Reply with only the word BANANA.');
    await turn(TOOL_PROMPT);
    expect(said).toEqual(['tool_result', 'DONE', 'read', 'BANANA', 'turn_ended running=false']);
    expect(standIn.state().diverged).toBeNull();
  });

  it('is not read once the user stops the reply, and the same Claude process takes the next message', async () => {
    const { turn, said, standIn } = chatWaiting('stop-with-waiting', BANANA, (chat) => void chat.interrupt());
    await turn(TOOL_PROMPT);
    expect(said).toEqual(['tool_result', 'notRead', 'turn_ended running=false']);
    await turn('Reply ok.');
    expect(said.slice(3)).toEqual(['ok', 'turn_ended running=false']);
    expect(launches(standIn)).toBe(1);
    expect(standIn.state().diverged).toBeNull();
  });

  it('is unsure when Claude Code is killed with it, and the resumed conversation does not hold it', async () => {
    const { turn, said, standIn, events, workDir, id } = chatWaiting('killed-with-waiting', BANANA);
    await turn(TOOL_PROMPT);
    expect(said).toEqual(['tool_result', 'unsure', 'ended']);
    const sessionId = sessionOf(events);
    const next = startChat([], { mode: 'full_auto', after: { standIn, workDir, resume: { current: { sessionId, messageIds: idsOf(events) }, hidden: new Map(), firstMessage: TOOL_PROMPT } } });
    expect(await next.chat.holdsMessage(id)).toBe(false);
    await next.turn('List every user message you have received so far, word for word. No tools.');
    expect((await getSessionMessages(sessionId)).map((m) => m.uuid)).not.toContain(id);
    expect(standIn.state().diverged).toBeNull();
  });
});

describe('looking for a handed over message after a restart (provider stand-ins)', () => {
  it('finds one the agent read in the saved session, before the chat says anything', async () => {
    const { turn, standIn, events, workDir, id } = chatWaiting('waiting-read-mid-reply', BANANA);
    await turn(TOOL_PROMPT);
    const resume = { current: { sessionId: sessionOf(events), messageIds: idsOf(events) }, hidden: new Map(), firstMessage: TOOL_PROMPT };
    const { chat } = startChat([], { mode: 'full_auto', after: { standIn, workDir, resume } });
    expect(await chat.holdsMessage(id)).toBe(true);
    expect(await chat.holdsMessage('0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10')).toBe(false);
  });
});

describe('rewinding around a message read mid-reply (provider stand-ins)', () => {
  const LIST = 'List every word in capital letters that I asked you to say, comma separated, nothing else.';

  /** Two turns, the first with a message read mid-reply. */
  async function twoTurns() {
    const chat = chatWaiting('waiting-read-mid-reply', BANANA);
    await chat.turn(TOOL_PROMPT);
    await chat.turn('Remember the word CHERRY. Reply ok.');
    return chat;
  }

  it.each(['in the open chat', 'after a restart'])('forks at the message after it, with it on the new branch: %s', async (when) => {
    const first = await twoTurns();
    const { standIn, events, workDir, id } = first;
    const [, second] = idsOf(events);
    expect(idsOf(events)).toHaveLength(2);
    const original = sessionOf(events);
    const resume = { current: { sessionId: original, messageIds: idsOf(events) }, hidden: new Map(), firstMessage: TOOL_PROMPT };
    const { chat, turn, events: later } = when === 'after a restart' ? startChat([], { mode: 'full_auto', after: { standIn, workDir, resume } }) : first;
    await chat.rewind(second, 'part-1');
    await turn(LIST);
    const branch = await getSessionMessages(sessionOf(later));
    expect(sessionOf(later)).not.toBe(original);
    expect(branch.map((m) => m.type)).toEqual(['user', 'assistant', 'user', 'user', 'assistant', 'assistant', 'user', 'assistant']);
    expect(branch[3]).toMatchObject({ uuid: id, message: { content: BANANA } });
    expect(JSON.stringify(branch)).not.toContain('CHERRY');
    expect(later.filter((e) => e.type === 'text_delta').at(-1)).toEqual({ type: 'text_delta', text: 'DONE, BANANA' });
    expect(standIn.state().diverged).toBeNull();
  });

  it('follows the ids of the messages before it onto the new branch, so a later rewind still finds them', async () => {
    const { chat, events, turn, standIn } = await twoTurns();
    const [first, second] = idsOf(events);
    await chat.rewind(second, 'part-1');
    await turn(LIST);
    const third = idsOf(events).at(-1)!;
    await chat.rewind(third, 'part-2');
    await chat.rewind(first, 'part-3');
    await chat.switchBack('part-1');
    expect(standIn.state().diverged).toBeNull();
  });
});

describe('a chat of the chat host on Claude Code (provider stand-ins)', () => {
  /** A chat whose user sends `text` while its first reply runs. */
  async function hosted(tape: string, text: string, onHandover: (host: ChatHost, chatId: string) => void = () => {}) {
    const events: ChatEvent[] = [];
    let standIn!: ReturnType<typeof startChat>['standIn'];
    const host: ChatHost = new ChatHost(
      {
        claude: (chatId, emit, _options, ports) => {
          const beginHandover = () => {
            const handover = ports!.beginHandover();
            if (handover) queueMicrotask(() => onHandover(host, chatId));
            return handover;
          };
          const started = startChat([tape], { mode: 'full_auto', onEvent: emit, beginHandover });
          standIn = started.standIn;
          return started.chat;
        },
      },
      ({ event }) => void (isSavedEvent(event) && events.push(event)),
    );
    const chatId = host.start('claude');
    await host.submit(chatId, host.typed(TOOL_PROMPT));
    expect(await host.submit(chatId, host.typed(text))).toEqual({ outcome: 'waiting' });
    const free = () => vi.waitFor(() => expect(host.isRunning(chatId)).toBe(false), { timeout: 10_000 });
    const story = () => events.flatMap((e) => (e.type === 'user_message' ? [e.midReply ? `mid-reply: ${e.text}` : `user: ${e.text}`] : e.type === 'text_delta' || e.type === 'notice' ? [e.text] : e.type === 'turn_ended' ? [e.outcome] : []));
    return { host, chatId, free, story, standIn };
  }

  it('shows what waited in the reply that read it, and empties the list', async () => {
    const { host, chatId, free, story, standIn } = await hosted('waiting-read-mid-reply', BANANA);
    await free();
    expect(story()).toEqual([`user: ${TOOL_PROMPT}`, `mid-reply: ${BANANA}`, 'DONE BANANA', 'done']);
    expect(host.queue.list(chatId)).toEqual({ held: false, messages: [] });
    expect(standIn.state().diverged).toBeNull();
  });

  it('holds what waited when the user stops, and starts no reply for it', async () => {
    const { host, chatId, free, story, standIn } = await hosted('stop-with-waiting', BANANA, (h, id) => void h.interrupt(id));
    await free();
    expect(story()).toEqual([`user: ${TOOL_PROMPT}`, 'done', 'Stopped']);
    expect(host.queue.list(chatId)).toMatchObject({ held: true, messages: [{ text: BANANA, state: 'waiting' }] });
    await host.submit(chatId, host.typed('Reply ok.'));
    await free();
    expect(story().slice(3)).toEqual([`user: ${BANANA}\n\nReply ok.`, 'ok', 'done']);
    expect(standIn.state().diverged).toBeNull();
  });
});
