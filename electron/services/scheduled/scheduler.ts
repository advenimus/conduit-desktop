/**
 * Scheduled chats on this computer, and the timer that starts their runs. Each run is a normal chat
 * on the chat host, started in the scheduled chat's own approval mode with its vaults, its
 * instructions as the first message. A run that needs the user waits in the approval queue like any
 * chat: nothing here closes it or answers for it, and the scheduled chat's next run waits until it
 * is done. A run time that passed while the run could not start (its vaults not open, or the last
 * run still working) runs once as soon as it can; missed times never pile up.
 *
 * The timer checks at each run time and at least every minute, so a moved or slept clock is seen;
 * the app also checks when a vault opens, the account changes, a chat stops working or the computer
 * wakes.
 */

import type { ChatHost } from '../chats/chat-host.js';
import { latestDue, nextRunAfter, sameTiming } from './schedule-timing.js';
import { readScheduledChat } from './scheduled-chat.js';
import type { RunWaiting, ScheduledChat, ScheduledChatSetup, ScheduledChatView, UnlockWaiting } from './scheduled-view.js';
import { runGate, type RunGate } from './scheduled-run-gate.js';
import { ranLate, waitsOnUnlock } from './run-notes.js';
import { SCHEDULED_PLAN_MESSAGE } from './scheduled-plan-gate.js';
import { mustStillBeWanted } from '../request-caller.js';
import type { SealedStoreStatus } from '../secure-store/sealed-store.js';

export type { RunWaiting, ScheduledChatView };

export const CHECK_EVERY_MS = 60_000;
/**
 * How long a plan that allows runs stands for due runs, so a run that waits asks the server only now
 * and then. A refusal, or no answer, stands only until the next timed check: a renewed plan runs then.
 */
export const PLAN_KEEP_MS = 5 * 60_000;

export interface ScheduledChatsStore {
  /** Whether scheduled chats are saved on this computer, or kept until the app quits. */
  status(): Promise<SealedStoreStatus>;
  /** Every account's scheduled chats as saved, unchecked. */
  load(): Promise<unknown[]>;
  save(chats: readonly unknown[]): Promise<void>;
  /** Only while unreadable: removes the saved file no key opens and saves what is kept in memory. */
  startOver(): Promise<void>;
}

export interface SchedulerDeps {
  readonly store: ScheduledChatsStore;
  readonly host: Pick<ChatHost, 'start' | 'typed' | 'send' | 'fail' | 'isWorking' | 'firstEvent'>;
  now(): number;
  newId(): string;
  /** The account signed in now; null in local mode. */
  viewer(): string | null;
  readonly vaults: { isOpen(vaultId: string): boolean; anyOpen(): boolean };
  /** Told when the scheduled chats change or a run starts, so the window shows them again. */
  changed(): void;
  /** Whether the signed-in account's plan runs scheduled chats now; asked before runs start. */
  readonly plan: { runsAllowed(): Promise<boolean> };
  /** Told once when a due run starts waiting for a vault to be unlocked, and once when it stops waiting. */
  readonly unlockWaits?: UnlockWaits;
}

export interface UnlockWait {
  readonly scheduleId: string;
  readonly name: string;
  readonly waiting: UnlockWaiting;
}

export interface UnlockWaits {
  waits(wait: UnlockWait): void;
  done(scheduleId: string): void;
}

const NOT_FOUND = 'This scheduled chat was not found.';
const LOG = '[scheduled]';

export class Scheduler {
  private chats: ScheduledChat[] = [];
  /** Saved entries this build cannot read (a newer build's, say); written back as they are, never dropped. */
  private unread: unknown[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Every change and check runs after the ones before it, so a run time never starts twice. */
  private queue: Promise<unknown> = Promise.resolve();
  /** What waited when the window was last told, so it hears when a due run starts or stops waiting. */
  private toldWaiting = '[]';
  /** The scheduled chats whose due run waits for an unlock, as last told. */
  private toldUnlock = new Set<string>();
  /** The account whose plan refused runs when last asked; undefined when the last answer allowed them. */
  private planRefusedFor: string | null | undefined = undefined;
  /** Whose plan was asked last, and until when that answer stands for due runs. */
  private planKept: { viewer: string | null; until: number } | null = null;
  private planGeneration = 0;
  /** A failed run closes its chat, which itself requests another check. Wait for the timer to retry. */
  private retryWriteAt: number | null = null;

  constructor(private readonly deps: SchedulerDeps) {}

  /** Reads the saved scheduled chats, then checks for runs that are due. */
  async start(): Promise<void> {
    this.stopped = false;
    await this.serial(async () => {
      const raw = await this.deps.store.load();
      const read = raw.map((entry) => ({ entry, chat: readScheduledChat(entry) }));
      this.chats = read.flatMap((r) => (r.chat ? [r.chat] : []));
      this.unread = read.flatMap((r) => (r.chat ? [] : [r.entry]));
      if (this.unread.length > 0) console.warn(`${LOG} some saved scheduled chats could not be read; they are kept`, { count: this.unread.length });
    });
    await this.check();
  }

  /** Whether scheduled chats are saved on this computer, or kept until the app quits. */
  async saving(): Promise<SealedStoreStatus | 'write_failed'> {
    return this.retryWriteAt === null ? this.deps.store.status() : 'write_failed';
  }

  /** Only while the saved scheduled chats cannot be read: deletes them and saves the ones made since. */
  async startOver(): Promise<void> {
    await this.serial(() => this.deps.store.startOver());
    this.deps.changed();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The signed-in account's scheduled chats, oldest first. */
  list(): ScheduledChatView[] {
    const now = this.deps.now();
    return this.mine().map((chat) => ({
      ...chat,
      nextRunAt: chat.paused ? null : nextRunAfter(chat.timing, Math.max(chat.since, now)),
      waiting: this.waitingOf(chat, now),
    }));
  }

  create(setup: ScheduledChatSetup): Promise<ScheduledChatView> {
    const ownerId = this.deps.viewer();
    return this.change(async () => {
      if (ownerId !== this.deps.viewer()) throw new Error(NOT_FOUND);
      const now = this.deps.now();
      const chat: ScheduledChat = { ...setup, id: this.deps.newId(), ownerId, paused: false, createdAt: now, since: now, lastRunChatId: null };
      await this.save([...this.chats, chat]);
      return chat.id;
    });
  }

  /** A new timing counts from now, so a run time it already passed today does not run. */
  update(id: string, setup: ScheduledChatSetup, paused?: boolean): Promise<ScheduledChatView> {
    return this.change(async () => {
      const chat = this.own(id);
      const kept = sameTiming(setup.timing, chat.timing);
      const updated = { ...chat, ...setup, timing: kept ? chat.timing : setup.timing, since: kept ? chat.since : this.deps.now() };
      // One approved edit must not dispatch a due job between the setup and the pause.
      await this.replace(this.withPause(updated, paused ?? chat.paused));
      return id;
    });
  }

  /** Resuming skips the run times it was paused for. */
  setPaused(id: string, paused: boolean): Promise<ScheduledChatView> {
    return this.change(async () => {
      await this.replace(this.withPause(this.own(id), paused));
      return id;
    });
  }

  private withPause(chat: ScheduledChat, paused: boolean): ScheduledChat {
    if (chat.paused === paused) return chat;
    return { ...chat, paused, since: paused ? chat.since : Math.max(chat.since, this.deps.now()) };
  }

  async remove(id: string): Promise<void> {
    await this.serial(async () => {
      mustStillBeWanted();
      this.own(id);
      await this.save(this.chats.filter((c) => c.id !== id));
    });
    this.deps.changed();
    await this.check();
  }

  /**
   * Starts a run at once, paused or not; the next run time stays as it was. Rejects with what to open.
   * Resolves to the run's chat once it has said its first thing, so it can be opened from its saved
   * record; rejects with the provider's reason when it could not start.
   */
  async runNow(id: string): Promise<string> {
    const { chatId, sent } = await this.serial(async () => {
      const chat = this.own(id);
      if (!(await this.askPlan(true))) throw new Error(SCHEDULED_PLAN_MESSAGE);
      const gate = this.gateOf(chat);
      if (gate.kind === 'wait_for_vaults') throw new Error(`Open ${gate.vaults.map((v) => v.name).join(', ')} first. This scheduled chat reaches ${gate.vaults.length === 1 ? 'it' : 'them'}.`);
      if (gate.kind !== 'start') throw new Error('Open a vault first.');
      const run = await this.fire(chat, this.deps.now(), chat.since);
      this.deps.changed();
      return run;
    });
    // Outside the queue, so a provider that is slow to start does not hold up the other runs.
    await Promise.race([this.deps.host.firstEvent(chatId), sent]);
    return chatId;
  }

  /** Starts each run that is due and can start, then sets the timer for the next check. */
  check(): Promise<void> {
    return this.serial(async () => {
      if (this.stopped) return;
      const now = this.deps.now();
      try {
        const dueJobs = this.mine().filter((c) => this.dueNotRunning(c, now));
        const allowed = dueJobs.length > 0 && await this.askPlan(false);
        let fired = false;
        for (const chat of dueJobs) {
          if (!allowed || this.stopped || this.planKept?.viewer !== this.deps.viewer()) break;
          if (this.retryWriteAt !== null && now < this.retryWriteAt) break;
          const due = latestDue(chat.timing, chat.since, now);
          if (due !== null && !this.lastRunWorking(chat) && this.gateOf(chat).kind === 'start') fired = (await this.fireDue(chat, due)) || fired;
        }
        const waiting = JSON.stringify(this.mine().flatMap((c) => {
          const w = this.waitingOf(c, now);
          return w === null ? [] : [[c.id, w]];
        }));
        if (fired || waiting !== this.toldWaiting) this.deps.changed();
        this.toldWaiting = waiting;
        this.tellUnlockWaits(now);
      } finally {
        if (!this.stopped) this.arm(now);
      }
    });
  }

  /** Starts one due run; a run that cannot start is tried again at the next check, and the others go on. */
  private async fireDue(chat: ScheduledChat, due: number): Promise<boolean> {
    try {
      await this.fire(chat, due, due);
      return true;
    } catch (err) {
      console.warn(`${LOG} a due run could not start; it is tried again at the next check`, { name: err instanceof Error ? err.name : 'Error' });
      return false;
    }
  }

  private tellUnlockWaits(now: number): void {
    const told = this.toldUnlock;
    this.toldUnlock = new Set();
    for (const chat of this.mine()) {
      const waiting = this.waitingOf(chat, now);
      if (!waitsOnUnlock(waiting)) continue;
      this.toldUnlock.add(chat.id);
      if (!told.has(chat.id)) this.deps.unlockWaits?.waits({ scheduleId: chat.id, name: chat.name, waiting });
    }
    for (const id of told) if (!this.toldUnlock.has(id)) this.deps.unlockWaits?.done(id);
  }

  private arm(now: number): void {
    if (this.timer) clearTimeout(this.timer);
    const next = Math.min(...this.mine().filter((c) => !c.paused).map((c) => nextRunAfter(c.timing, Math.max(c.since, now))));
    const delay = Math.min(CHECK_EVERY_MS, Math.max(0, next - now));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.check().catch((err) => console.error(`${LOG} the check for due runs failed`, { name: err instanceof Error ? err.name : 'Error' }));
    }, delay);
    this.timer.unref?.();
  }

  private async fire(chat: ScheduledChat, due: number, since: number): Promise<{ chatId: string; sent: Promise<void> }> {
    const instructions = this.deps.host.typed(chat.instructions);
    const chatId = this.deps.host.start(chat.provider, {
      model: chat.model,
      effort: chat.effort,
      approvalMode: chat.approvalMode,
      reach: chat.reach,
      ...(chat.memoryOff ? { memoryOff: true } : {}),
      context: { kind: 'scheduled', name: chat.name },
      run: { scheduleId: chat.id, due, late: ranLate(due, this.deps.now()) },
    });
    try {
      await this.replace({ ...chat, since, lastRunChatId: chatId });
    } catch (err) {
      this.deps.host.fail(chatId, 'The scheduled run could not be saved, so it did not start.');
      throw err;
    }
    if (this.stopped || this.planKept?.viewer !== chat.ownerId || this.gateOf(chat).kind !== 'start') {
      this.deps.host.fail(chatId, 'The account, plan or vault changed before this run could start.');
      await this.replace(chat);
      throw new Error('The scheduled run is no longer available.');
    }
    // Not awaited: a reply can wait on the user for as long as it takes. A run that could not start
    // ends with the reason, so it shows as a failed run like one that failed later.
    const sent = this.deps.host.send(chatId, instructions);
    sent.catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      // The message may quote the instructions; the run shows it.
      console.warn(`${LOG} a run did not take its instructions`, { name: err instanceof Error ? err.name : 'Error' });
      this.deps.host.fail(chatId, message);
    });
    return { chatId, sent };
  }

  private waitingOf(chat: ScheduledChat, now: number): RunWaiting | null {
    if (chat.paused || latestDue(chat.timing, chat.since, now) === null) return null;
    if (this.lastRunWorking(chat)) return { on: 'previous_run', chatId: chat.lastRunChatId! };
    if (this.planRefusedFor === this.deps.viewer()) return { on: 'plan' };
    const gate = this.gateOf(chat);
    if (gate.kind === 'wait_for_vaults') return { on: 'vaults', vaults: gate.vaults };
    return gate.kind === 'wait_for_any_vault' ? { on: 'any_vault' } : null;
  }

  /** A run time passed and its last run is not still working, so the plan decides whether it starts. */
  private dueNotRunning(chat: ScheduledChat, now: number): boolean {
    if (chat.paused || latestDue(chat.timing, chat.since, now) === null) return false;
    return !this.lastRunWorking(chat);
  }

  private lastRunWorking(chat: ScheduledChat): boolean {
    return chat.lastRunChatId !== null && this.deps.host.isWorking(chat.lastRunChatId);
  }

  /** The app learned the plan may have changed (a new tier, another account): the next due run asks it again. */
  planChanged(): void {
    this.planGeneration++;
    this.planKept = null;
  }

  /**
   * Asks the plan and keeps the answer for the waiting rows; an answer that cannot be had refuses. For
   * due runs an allowance stands for a while, a refusal or no answer until the next timed check; Run
   * now always asks.
   */
  private async askPlan(now: boolean): Promise<boolean> {
    const viewer = this.deps.viewer();
    const generation = this.planGeneration;
    const kept = this.planKept;
    if (!now && kept !== null && kept.viewer === viewer && this.deps.now() < kept.until) return this.planRefusedFor !== viewer;
    let allowed = false;
    try {
      allowed = await this.deps.plan.runsAllowed();
    } catch (err) {
      console.warn(`${LOG} the plan check failed; runs wait`, { name: err instanceof Error ? err.name : 'Error' });
    }
    if (generation !== this.planGeneration || this.deps.viewer() !== viewer || this.stopped) return false;
    this.planRefusedFor = allowed ? undefined : viewer;
    this.planKept = { viewer, until: this.deps.now() + (allowed ? PLAN_KEEP_MS : CHECK_EVERY_MS) };
    return allowed;
  }

  private gateOf(chat: ScheduledChat): RunGate {
    return runGate({ owner: chat.ownerId, viewer: this.deps.viewer(), reach: chat.reach, isOpen: (id) => this.deps.vaults.isOpen(id), anyOpen: this.deps.vaults.anyOpen() });
  }

  private mine(): ScheduledChat[] {
    const viewer = this.deps.viewer();
    return this.chats.filter((c) => c.ownerId === viewer);
  }

  private own(id: string): ScheduledChat {
    const chat = this.mine().find((c) => c.id === id);
    if (!chat) throw new Error(NOT_FOUND);
    return chat;
  }

  private replace(chat: ScheduledChat): Promise<void> {
    return this.save(this.chats.map((c) => (c.id === chat.id ? chat : c)));
  }

  /** Never publish edits or send a run's instructions before the store accepts the new list. */
  private async save(next: ScheduledChat[]): Promise<void> {
    try {
      await this.deps.store.save([...next, ...this.unread]);
    } catch (err) {
      this.retryWriteAt = this.deps.now() + CHECK_EVERY_MS;
      this.deps.changed();
      throw err;
    }
    this.chats = next;
    this.retryWriteAt = null;
  }

  /** Applies a change, saves, tells the window and checks for due runs; resolves to the changed chat. */
  private async change(apply: () => Promise<string>): Promise<ScheduledChatView> {
    const id = await this.serial(() => {
      mustStillBeWanted();
      return apply();
    });
    this.deps.changed();
    await this.check();
    const view = this.list().find((c) => c.id === id);
    if (!view) throw new Error(NOT_FOUND);
    return view;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }
}
