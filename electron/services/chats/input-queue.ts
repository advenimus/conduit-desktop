// The prompt stream a chat hands its provider: open for the whole chat, so the provider never sees
// the input end (Claude Code refuses tool calls once its input is closed).

export class InputQueue<T> implements AsyncIterable<T> {
  private buffer: T[] = [];
  private waiting: ((result: IteratorResult<T>) => void) | null = null;
  private closed = false;
  private readonly draining = new Set<() => void>();

  push(item: T): void {
    if (this.closed) return;
    const waiting = this.waiting;
    if (waiting) {
      this.waiting = null;
      waiting({ value: item, done: false });
    } else {
      this.buffer.push(item);
    }
  }

  close(): void {
    this.closed = true;
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.({ value: undefined, done: true });
    this.drain();
  }

  /** Settles once the reader came back for more, so it is done with every item pushed so far; at once when closed. */
  drained(): Promise<void> {
    if (this.closed || this.waiting) return Promise.resolve();
    return new Promise((resolve) => this.draining.add(resolve));
  }

  private drain(): void {
    for (const resolve of this.draining) resolve();
    this.draining.clear();
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        const item = this.buffer.shift();
        if (item !== undefined) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiting = resolve;
          this.drain();
        });
      },
    };
  }
}
