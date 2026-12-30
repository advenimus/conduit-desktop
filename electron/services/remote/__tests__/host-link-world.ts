// A host link with a paired stand-in phone in session, over fake chats and scheduled chats, for tests of the host side.
import { vi } from 'vitest';
import { HostLink, type RemoteActionEntry } from '../host-link.js';
import type { RemoteChats } from '../remote-chats.js';
import type { RemoteScheduled } from '../remote-scheduled.js';
import { pairedLink, RemotePhone } from './remote-phone.js';

type Mocked<T> = { [K in keyof T]: ReturnType<typeof vi.fn> };

export function linkWorld() {
  const { link, phoneKey } = pairedLink();
  const chats = {
    info: vi.fn(),
    summary: vi.fn(),
    list: vi.fn(async () => ({ chats: [], needsYou: [] })),
    read: vi.fn(),
    send: vi.fn(async () => {}),
    submit: vi.fn(async () => ({ outcome: 'sent' })),
    queueRemove: vi.fn(async () => {}),
    queueSendNow: vi.fn(async () => ({ outcome: 'sent' })),
    start: vi.fn(),
    watch: vi.fn(),
    question: vi.fn(async () => null),
    answer: vi.fn(),
    rewindPlan: vi.fn(),
    rewind: vi.fn(async () => {}),
    picture: vi.fn(),
    sessions: vi.fn(async () => []),
    sessionPicture: vi.fn(async () => null),
    settings: vi.fn(),
    change: vi.fn(async () => {}),
    continue: vi.fn(async () => {}),
    mark: vi.fn(async () => {}),
    switchBack: vi.fn(async () => {}),
    search: vi.fn(async () => []),
    memoryUndo: vi.fn(async () => {}),
    memoryKeep: vi.fn(async () => {}),
    declineMemoryOffer: vi.fn(async () => {}),
  } as Mocked<RemoteChats> & RemoteChats;
  const scheduled = {
    list: vi.fn(async () => []),
    setPaused: vi.fn(),
    runNow: vi.fn(async () => 'run-chat'),
  } as Mocked<RemoteScheduled> & RemoteScheduled;
  const sent: Buffer[] = [];
  const logged: RemoteActionEntry[] = [];
  const state = { signedIn: true };
  const host = new HostLink(link, {
    chats,
    scheduled,
    send: (frames) => sent.push(...frames),
    log: (entry) => logged.push(entry),
    signedIn: () => state.signedIn,
    planAllows: async () => true,
    now: () => 1000,
  });
  const phone = new RemotePhone(link, phoneKey);
  const take = () => phone.read(sent.splice(0));
  async function connect() {
    await host.receive(phone.hello());
    phone.answer(sent.splice(0)[0]);
  }
  async function ask(t: string, args?: Record<string, unknown>, id?: string) {
    const req = phone.request(t, args, id);
    for (const f of req.frames) await host.receive(f);
    return take();
  }
  /** Sends several requests in one go, as a phone may, and reads every answer once all are served. */
  async function askTogether(requests: readonly (readonly [string, Record<string, unknown>?])[]) {
    const frames = requests.flatMap(([t, args]) => phone.request(t, args).frames);
    await Promise.all(frames.map((f) => host.receive(f)));
    return take();
  }
  return { host, chats, scheduled, logged, state, take, connect, ask, askTogether };
}
