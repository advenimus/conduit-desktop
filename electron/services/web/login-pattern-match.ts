/**
 * Runs login address patterns against page addresses in a worker thread, so a pattern that
 * backtracks for hours never blocks the main process. A match that takes longer than
 * LOGIN_PATTERN_TIME_LIMIT_MS counts as no match: the worker is stopped (V8 cannot stop a running
 * expression any other way) and a new one starts on the next match. A pattern that ran out of time
 * is not run again until the app restarts.
 */

import { Worker } from 'node:worker_threads';
import { LOGIN_PATTERN_MAX_PAGE_LENGTH, usableLoginPattern } from './login-pattern.js';

/** A login pattern runs at most this long against one page address. */
export const LOGIN_PATTERN_TIME_LIMIT_MS = 200;
/** Patterns remembered as too slow; past this, the oldest is forgotten. */
const SLOW_PATTERNS_MAX = 100;
const LOG = '[autofill]';

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', ({ id, pattern, page }) => {
  let matches = false;
  try {
    matches = new RegExp(pattern).test(page);
  } catch {
    matches = false;
  }
  parentPort.postMessage({ id, matches });
});
`;

export interface PatternWorker {
  postMessage(message: { id: number; pattern: string; page: string }): void;
  on(event: 'message', listener: (message: { id: number; matches: boolean }) => void): unknown;
  on(event: 'online', listener: () => void): unknown;
  on(event: 'error' | 'exit', listener: (arg: unknown) => void): unknown;
  terminate(): Promise<number>;
  unref(): void;
}

export interface LoginPatternMatcher {
  /** Whether the page address matches the pattern; false when either is unusable or the match ran out of time. */
  matches(pattern: string, page: string | null): Promise<boolean>;
  stop(): void;
}

interface Pending {
  readonly resolve: (matches: boolean) => void;
  /** Started once the worker runs, so its start-up is not counted against the pattern. */
  timer: ReturnType<typeof setTimeout> | null;
}

interface Running {
  readonly worker: PatternWorker;
  readonly online: Promise<boolean>;
}

export function createLoginPatternMatcher(
  limitMs: number = LOGIN_PATTERN_TIME_LIMIT_MS,
  spawn: () => PatternWorker = () => new Worker(WORKER_SOURCE, { eval: true }),
): LoginPatternMatcher {
  let current: Running | null = null;
  let nextId = 0;
  const pending = new Map<number, Pending>();
  const slow = new Set<string>();

  const settleAll = (matches: boolean): void => {
    for (const [id, p] of pending) {
      if (p.timer) clearTimeout(p.timer);
      p.resolve(matches);
      pending.delete(id);
    }
  };

  const drop = (w: PatternWorker): void => {
    if (current?.worker !== w) return;
    current = null;
    settleAll(false);
    void w.terminate().catch(() => undefined);
  };

  const running = (): Running => {
    if (current) return current;
    const w = spawn();
    w.unref();
    const online = new Promise<boolean>((resolve) => {
      w.on('online', () => resolve(true));
      w.on('error', (err) => {
        console.warn(`${LOG} the login pattern worker failed`, { name: err instanceof Error ? err.name : 'Error' });
        resolve(false);
        drop(w);
      });
      w.on('exit', () => {
        resolve(false);
        drop(w);
      });
    });
    w.on('message', ({ id, matches }) => {
      const p = pending.get(id);
      if (!p) return;
      if (p.timer) clearTimeout(p.timer);
      pending.delete(id);
      p.resolve(matches === true);
    });
    current = { worker: w, online };
    return current;
  };

  const tooSlow = (pattern: string): void => {
    if (slow.size >= SLOW_PATTERNS_MAX) slow.delete(slow.values().next().value as string);
    slow.add(pattern);
    console.warn(`${LOG} a login URL pattern took too long and is not used until Conduit restarts`, { limitMs });
  };

  return {
    matches(pattern, page) {
      const usable = usableLoginPattern(pattern);
      if (usable === null || page === null || page === '' || page.length > LOGIN_PATTERN_MAX_PAGE_LENGTH || slow.has(usable)) {
        return Promise.resolve(false);
      }
      const { worker: w, online } = running();
      const id = ++nextId;
      return new Promise<boolean>((resolve) => {
        const entry: Pending = { resolve, timer: null };
        pending.set(id, entry);
        void online.then((ok) => {
          if (!ok || !pending.has(id)) return;
          entry.timer = setTimeout(() => {
            tooSlow(usable);
            // The others waiting behind it count as no match too: the worker they wait on is stopped.
            drop(w);
          }, limitMs);
          w.postMessage({ id, pattern: usable, page });
        });
      });
    },
    stop() {
      if (current) drop(current.worker);
    },
  };
}

let shared: LoginPatternMatcher | null = null;

export function appLoginPatternMatcher(): LoginPatternMatcher {
  shared ??= createLoginPatternMatcher();
  return shared;
}
