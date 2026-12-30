// @vitest-environment node
// A crash at any moment while messages wait, go out or are handed over: the folder is copied after
// every write and every time the provider gets something, and each copy is opened as a restart would.
// A message the provider may have is never free to go again, and no message is in neither place.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { app, CHAT, newFolder, removeFolders } = await import('./chat-queue-saved-world.js');
const { settle } = await import('./chat-queue-world.js');

type App = ReturnType<typeof app>;

interface Moment {
  readonly at: string;
  readonly dir: string;
  /** What the provider had by then, joined messages as one. */
  readonly got: readonly string[];
  /** The waiting messages the user had sent and been told of by then. */
  readonly asked: readonly string[];
}

afterEach(() => {
  vi.restoreAllMocks();
  removeFolders();
});

/** Runs `story` and keeps the folder as it was at every moment in it. */
async function moments(story: (a: App, waits: (text: string) => Promise<void>, handOver: () => ReturnType<App['providers'][number]['beginHandover']>) => Promise<void>) {
  const a = app();
  const claude = await a.replying('Check the backups');
  await a.written();
  const got: string[] = [];
  const asked: string[] = [];
  const all: Moment[] = [];
  const keep = (at: string) => {
    const dir = newFolder();
    copy(a.dir, dir);
    all.push({ at, dir, got: [...got], asked: [...asked] });
  };
  const send = claude.send.bind(claude);
  claude.send = async (text, own, stopped) => {
    got.push(text);
    keep(`provider got: ${text}`);
    await send(text, own, stopped);
  };
  const { renameSync, appendFileSync, rmSync } = fs;
  const watched = <F extends (...args: never[]) => unknown>(name: string, real: F) =>
    ((...args: Parameters<F>) => {
      const result = real(...args);
      if (String(args[0]).startsWith(a.dir)) keep(`${name} ${path.basename(String(args[args.length === 2 && name === 'rename' ? 1 : 0]))}`);
      return result;
    }) as unknown as F;
  vi.spyOn(fs, 'renameSync').mockImplementation(watched('rename', renameSync));
  vi.spyOn(fs, 'appendFileSync').mockImplementation(watched('append', appendFileSync) as typeof fs.appendFileSync);
  vi.spyOn(fs, 'rmSync').mockImplementation(watched('rm', rmSync) as typeof fs.rmSync);
  await story(
    a,
    async (text) => {
      await a.says(text);
      asked.push(text);
    },
    () => {
      const handover = claude.beginHandover();
      if (handover) {
        got.push(handover.text);
        keep(`provider was handed: ${handover.text}`);
      }
      return handover;
    },
  );
  await a.written();
  vi.restoreAllMocks();
  return { all, secureStore: a.secureStore };
}

function copy(from: string, to: string): void {
  fs.cpSync(from, to, { recursive: true });
}

/** What each message came to in the app opened after a crash at each moment; a moment that breaks a rule says so. */
async function broken({ all, secureStore }: Awaited<ReturnType<typeof moments>>): Promise<string[]> {
  const problems: string[] = [];
  for (const [i, moment] of all.entries()) {
    const after = app({ dir: moment.dir, secureStore });
    const said = (await after.said()).flatMap((text) => text.split('\n\n'));
    const { held, messages } = await after.waiting();
    const got = moment.got.flatMap((text) => text.split('\n\n'));
    const tell = (what: string) => problems.push(`${moment.at}: ${what}`);
    if (messages.length > 0 && !held) tell('the list is not held');
    for (const text of moment.asked) {
      const shown = said.filter((t) => t === text).length;
      const waiting = messages.filter((m) => m.text === text);
      if (shown + waiting.length === 0) tell(`"${text}" is lost`);
      if (shown + waiting.length > 1) tell(`"${text}" is there twice`);
      if (got.includes(text) && waiting.some((m) => m.state !== 'unsure')) tell(`"${text}" could go twice`);
      // The mark is written first, so at the one moment before the provider gets it, it reads as unsure too.
      const next = (all[i + 1] ?? moment).got.flatMap((t) => t.split('\n\n'));
      if (!next.includes(text) && waiting.some((m) => m.state !== 'waiting')) tell(`"${text}" never left, but nobody can tell`);
    }
  }
  return problems;
}

describe('a crash', () => {
  it('while messages wait and go out as the reply ends loses none and leaves none to go twice', async () => {
    const story = await moments(async (a, waits) => {
      await waits('Skip web-02');
      await waits('Then mail me');
      a.provider().end();
      await settle();
      await waits('And the logs');
      a.provider().end();
      await settle();
    });
    expect(story.all.length).toBeGreaterThan(8);
    expect(await broken(story)).toEqual([]);
  });

  it('while messages are handed over and read loses none and leaves none to go twice', async () => {
    const story = await moments(async (a, waits, handOver) => {
      await waits('Skip web-02');
      const first = handOver()!;
      await waits('Then mail me');
      first.read();
      // In the same turn, before anything of the first is saved.
      const second = handOver()!;
      await settle();
      second.read();
      a.provider().end();
      await settle();
    });
    expect(await broken(story)).toEqual([]);
  });

  it('while a handover comes back and the message goes at the end loses none and leaves none to go twice', async () => {
    const story = await moments(async (a, waits, handOver) => {
      await waits('Skip web-02');
      const handover = handOver()!;
      await settle();
      handover.notRead();
      // Not the provider's any more, so from here it may go again.
      await a.written();
    });
    expect(await broken({ ...story, all: story.all.slice(0, -1) })).toEqual([]);
    const last = story.all.at(-1)!;
    expect(await app({ dir: last.dir, secureStore: story.secureStore }).list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('while a message is sent now loses none and leaves none to go twice', async () => {
    const story = await moments(async (a, waits) => {
      await waits('Skip web-02');
      await waits('Stop at once');
      await a.ask('chat_send_now', { id: await a.idOf('Stop at once') });
      await settle();
      a.provider().end();
      await settle();
    });
    expect(await broken(story)).toEqual([]);
  });

  it('that cuts a write of the waiting messages short leaves the ones before it', async () => {
    const before = app();
    await before.replying();
    await before.says('Skip web-02');
    await before.written();
    fs.writeFileSync(path.join(before.dir, `${CHAT}.waiting.tmp`), 'half a li');
    expect(await before.restart().list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});
