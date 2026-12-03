export class BusyError extends Error {
  constructor() {
    super('too many backend calls waiting');
    this.name = 'BusyError';
  }
}

export interface CallLimiter {
  run<T>(call: () => Promise<T>): Promise<T>;
  readonly active: number;
  readonly waiting: number;
}

/**
 * Runs at most `concurrency` calls at once and queues up to `queueLimit` more; past that a call is
 * refused with BusyError at once. This is what keeps a reconnect storm from overloading the backend.
 */
export function createCallLimiter(concurrency: number, queueLimit: number): CallLimiter {
  let active = 0;
  const queue: (() => void)[] = [];

  // A finishing call hands its slot straight to the next waiter, so no new call can slip in between.
  const next = () => {
    const waiter = queue.shift();
    if (waiter) waiter();
    else active -= 1;
  };

  return {
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
    async run<T>(call: () => Promise<T>): Promise<T> {
      if (active >= concurrency) {
        if (queue.length >= queueLimit) throw new BusyError();
        await new Promise<void>((resolve) => queue.push(resolve));
      } else {
        active += 1;
      }
      try {
        return await call();
      } finally {
        next();
      }
    },
  };
}
