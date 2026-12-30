// @vitest-environment node
// Messages, Stop, Send now, closing and opening again, and the provider's own doings, crossing each
// other at random: a phone old and new, a rewind, a question asked again, and a provider that is slow,
// takes a message despite Stop, or never answers, and a disk that fails. A failure names its seed: put it in SEEDS alone to
// play the same run again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, FAILED, deferred, settle, world } = await import('./chat-queue-world.js');

const { CHAT_IDLE_STOP_MS } = await import('../../services/chats/chat-host.js');
const { continueChat, sendToChat, submitOrContinue } = await import('../chats.js');

const SEEDS = Array.from({ length: 1500 }, (_, i) => i + 1);
const STEPS = 45;
/** Nobody answers these, so what waits for one is settled by a Stop or by the chat closing. */
const NEVER = new Promise<void>(() => {});
const QUESTION = { type: 'question' as const, tool: 'web_click', input: {}, kind: 'normal' as const, vault: { id: 'v-1', name: 'Work' }, detail: { type: 'tool_call' as const, tool: 'web_click', tool_class: 'act' as const, target: null, summary: null } };
const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };

function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function play(seed: number): Promise<string[]> {
  const random = randomFrom(seed);
  const chance = (share: number) => random() < share;
  const oneOf = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  /** What a run before this one left on the list; read once, and only after the disk let it. */
  const left: string[] = [];
  const disk = { fails: false };
  const w: ReturnType<typeof world> = world({
    waiting: {
      load: async () => {
        if (disk.fails) throw new Error('The waiting messages of this chat could not be read. Try again.');
        return left.map((text, i) => ({ id: `left-${i}`, text, state: 'waiting' as const }));
      },
      save: () => !disk.fails,
      keep: (text) => ({ text }),
    },
    askAgain: async (_chat, _provider, question, _emit, stopped) => {
      await (chance(0.2) ? NEVER : gate());
      return stopped.aborted ? null : { question, result: 'allowed', message: null };
    },
    reopen: async () => ({ point: { conversationId: 'session-1', model: null }, saved: w.events() }),
  });
  const { host, ipc, opening } = w;
  const trace: string[] = [];
  const wrong: string[] = [];
  const words: string[] = [];
  const givenBack: string[] = [];
  const everUnsure = new Set<string>();
  /** What the agent read during a reply, and its own record of it. */
  const read: string[] = [];
  const history = new Set<string>();
  /** How often the user sent a message again that the provider could not be asked about. */
  const again = new Map<string, number>();
  /** What the user let go ahead of others. */
  const sentNow = new Set<string>();
  const handovers: Array<{ handover: NonNullable<ReturnType<ReturnType<typeof w.provider>['beginHandover']>>; provider: ReturnType<typeof w.provider> }> = [];
  let gates: Array<() => void> = [];
  let calls = 0;
  /** What had started when the user pressed Stop; null once they sent something again. */
  let stoppedAt: number | null = null;
  let afterStop = false;

  const inIt = (text: string) => words.filter((word) => text.includes(word));
  const started = () => w.providers.flatMap((p) => p.sent);
  /** What started since the Stop, but for a message its provider took too late, which is stopped at once. */
  const startedAnyway = () => started().length - w.providers.reduce((n, p) => n + p.tooLate.length, 0);
  const listed = () => host.queue.list(CHAT).messages;
  const gate = () => {
    const { promise, resolve } = deferred();
    gates.push(resolve);
    return promise;
  };
  const type = () => {
    const word = `<${words.length + 1}>`;
    words.push(word);
    return word;
  };
  const call = (channel: string, args: object, typed: string | null) => {
    calls += 1;
    if (channel !== 'chat_interrupt') stoppedAt = null;
    afterStop = channel === 'chat_interrupt';
    track(ipc.invoke(channel, { chatId: CHAT, ...args }), typed);
  };
  const track = (asked: Promise<unknown>, typed: string | null) => {
    void asked.then(
      (answer) => {
        const outcome = (answer as { outcome?: string } | undefined)?.outcome;
        if (typed && outcome === 'stopped') givenBack.push(typed);
      },
      () => {
        if (typed) givenBack.push(typed);
      },
    ).finally(() => (calls -= 1));
  };

  const phone = (send: (words: ReturnType<typeof host.typed>) => Promise<unknown>) => {
    const text = type();
    calls += 1;
    stoppedAt = null;
    afterStop = false;
    track(send(host.typed(text)), text);
  };

  w.onEvent((event) => {
    if (afterStop && event.type === 'turn_ended' && event.outcome === 'error') wrong.push(`an error after Stop: ${event.message}`);
  });
  host.queue.onChange((chatId) => {
    for (const m of host.queue.list(chatId).messages) if (m.state === 'unsure') inIt(m.text).forEach((word) => everUnsure.add(word));
  });
  opening.holds = async (id) => history.has(id);
  w.saved.sees.mockResolvedValue(true);

  const STEP: Record<string, () => void> = {
    send: () => {
      const text = type();
      call('chat_send', { text }, text);
    },
    sendNow: () => {
      const text = type();
      sentNow.add(text);
      call('chat_send_now', { text }, text);
    },
    sendNowWaiting: () => {
      if (listed().length === 0) return;
      const { id, text, state } = oneOf(listed());
      // A chat that opens for it asks the provider first; what that is known to have is not sent again. It
      // is asked of the last try only, so one the user sent again before may go once more when they say so.
      const asks = w.provider().closed || w.provider().asleep;
      if (state === 'unsure') for (const word of inIt(text)) if (!asks || again.has(word) || !read.some((had) => had.includes(word))) again.set(word, (again.get(word) ?? 0) + 1);
      inIt(text).forEach((word) => sentNow.add(word));
      call('chat_send_now', { id }, null);
    },
    take: () => {
      if (listed().length === 0) return;
      const { id, text } = oneOf(listed());
      void ipc.invoke('chat_queue_take', { chatId: CHAT, id }).then(() => givenBack.push(...inIt(text)), () => {});
    },
    stop: () => {
      call('chat_interrupt', {}, null);
      stoppedAt = startedAnyway();
    },
    goOn: () => {
      const text = chance(0.7) ? type() : null;
      call('chat_continue', text ? { text } : {}, text);
    },
    archive: () => host.close(CHAT, 'archive'),
    lock: () => void host.pause(CHAT, LOCK),
    dies: () => w.provider().closed || w.provider().emit({ type: 'ended', message: 'Claude stopped working on this chat' }),
    ends: () => w.provider().replying && w.provider().end(chance(0.75) ? undefined : FAILED, { late: chance(0.3) }),
    handsOver: () => {
      const provider = w.provider();
      const handover = provider.beginHandover();
      if (handover) handovers.push({ handover, provider });
    },
    handoverSettles: () => {
      const next = handovers.shift();
      // A provider that closed or stopped its process reads nothing any more, and says nothing of it.
      if (!next || next.provider.closed || next.provider.asleep) return;
      const { handover } = next;
      const how = oneOf(['read', 'notRead', 'unsure'] as const);
      if (how === 'read' || (how === 'unsure' && chance(0.5))) {
        history.add(handover.id);
        read.push(handover.text);
      }
      handover[how]();
    },
    slow: () => {
      w.provider().startUp = gate();
      opening.wait = chance(0.5) ? gate() : null;
    },
    slowStop: () => {
      const provider = w.provider();
      const wait = gate();
      // A provider's Stop always ends the reply, sooner or later, and never fails.
      provider.interrupt = async () => {
        await wait;
        if (provider.replying) provider.end(FAILED);
      };
    },
    refuses: () => (w.provider().refusal = chance(0.5) ? new Error('Claude Code is signed out.') : null),
    opens: () => (opening.refusal = chance(0.3) ? new Error('Claude could not start.') : null),
    goesQuiet: () => void vi.advanceTimersByTime(CHAT_IDLE_STOP_MS),
    phone: () => phone((words) => submitOrContinue(w.deps, CHAT, words)),
    olderPhone: () => phone((words) => (host.isOpen(CHAT) ? sendToChat(w.deps, CHAT, words) : continueChat(w.deps, CHAT, words))),
    rewinds: () => {
      const provider = w.provider();
      const wait = chance(0.7) ? gate() : null;
      const fails = chance(0.3);
      provider.rewind = async () => {
        await wait;
        if (fails) throw new Error('Claude could not go back.');
        provider.emit({ type: 'conversation', id: 'session-1', model: null });
      };
      const last = w.events().filter((e) => e.type === 'user_message' && e.id !== undefined).at(-1);
      if (last?.type === 'user_message') void ipc.invoke('chat_rewind', { chatId: CHAT, messageId: last.id }).catch(() => {});
    },
    ignoresStop: () => void (w.provider().ignoresStop = chance(0.5)),
    settlesLate: () => void (w.provider().settles = chance(0.6) ? gate() : null),
    closesAsking: () => {
      const provider = w.provider();
      if (!provider.replying) return;
      provider.emit({ ...QUESTION, id: `q-${words.length}` });
      host.close(CHAT);
    },
    diskFails: () => void (disk.fails = chance(0.4)),
    passes: () => gates.splice(0, 1).forEach((open) => open()),
  };
  const NAMES = Object.keys(STEP).flatMap((name) => (['send', 'ends', 'passes', 'handsOver', 'handoverSettles', 'goesQuiet'].includes(name) ? [name, name, name] : [name]));

  if (chance(0.3)) {
    // A chat from before a restart, with what waited in it.
    left.push(type(), type());
    for (let i = 0; i < 6 && w.providers.length === 0; i += 1) {
      disk.fails = i === 0 && chance(0.5);
      STEP[oneOf(['goOn', 'phone', 'olderPhone'])]();
      if (chance(0.5)) STEP.phone();
      if (chance(0.3)) STEP.stop();
      await settle();
    }
  } else {
    host.start('claude');
    w.provider().emit({ type: 'conversation', id: 'session-1', model: null });
    STEP.send();
  }
  for (let i = 0; i < STEPS; i += 1) {
    const name = oneOf(NAMES);
    trace.push(name);
    // Ten minutes pass, so whatever was to happen at once did.
    if (name === 'goesQuiet') await settle();
    STEP[name]();
    if (chance(0.6)) await settle();
    else await Promise.resolve();
    if (stoppedAt !== null && startedAnyway() > stoppedAt) wrong.push(`step ${i}: something started after Stop`);
  }
  await settle();
  for (let i = 0; i < 20 && (gates.length > 0 || calls > 0); i += 1) {
    gates.forEach((open) => open());
    gates = [];
    await settle();
  }

  if (host.isAsking(CHAT)) {
    // A question nobody answers: the user stops the chat.
    STEP.stop();
    await settle();
  }

  const resent = (word: string) => everUnsure.has(word) || sentNow.has(word);
  for (const text of [...started(), ...read]) {
    const order = inIt(text).filter((word) => !resent(word)).map((word) => words.indexOf(word));
    if (order.some((at, i) => i > 0 && at < order[i - 1])) wrong.push(`out of order: ${text}`);
  }
  if (w.events().some((e) => e.type === 'user_message' && e.text.startsWith('Context from Conduit'))) wrong.push('the chat shows what only the agent is told');
  if (stoppedAt !== null && w.provider().running) wrong.push('a reply runs after Stop');
  if (host.isOpen(CHAT) && !w.provider().running && handovers.every((h) => h.provider.closed || h.provider.asleep)) {
    if (host.isWorking(CHAT)) wrong.push('works, with nothing running');
    const { held, messages } = host.queue.list(CHAT);
    if (!held && messages.length > 0) wrong.push('nothing runs, and what waits is not on hold');
  }
  if (calls > 0) wrong.push(`${calls} calls never answered`);
  if (!host.isOpen(CHAT) && listed().some((m) => m.state === 'sending')) wrong.push('a closed chat still says a message is being sent');
  for (const word of words) {
    const agent = [...started(), ...read].filter((text) => text.includes(word)).length;
    const list = listed().filter((m) => m.text.includes(word)).length;
    const back = givenBack.filter((text) => text === word).length;
    const places = `agent ${agent}, list ${list}, given back ${back}`;
    // Nobody can tell whether the agent has one of these, so the user may send it once more.
    if (everUnsure.has(word) ? agent + list + back === 0 || list > 1 || agent > 1 + (again.get(word) ?? 0) : agent + list + back !== 1) wrong.push(`${word}: ${places}`);
  }
  return wrong.length > 0 ? [`seed ${seed}`, ...wrong, trace.join(' ')] : [];
}

describe('whatever crosses a message', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('leaves it with the agent once, on the list, or back with its caller, and starts nothing after Stop', { timeout: 30_000 }, async () => {
    const failures: string[][] = [];
    for (const seed of SEEDS) {
      const wrong = await play(seed);
      if (wrong.length > 0) failures.push(wrong);
    }
    expect(failures.slice(0, 3), `${failures.length} of ${SEEDS.length} runs went wrong`).toEqual([]);
  });
});
