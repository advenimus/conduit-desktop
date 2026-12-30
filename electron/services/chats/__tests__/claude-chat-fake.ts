// A stand-in for the Agent SDK's query() at the seam: records what the chat started Claude with and
// lets a test play the messages Claude would send.

export type Recorded = { prompt: AsyncIterable<unknown>; options: Record<string, unknown> };

export interface FakeQuery {
  calls: Recorded[];
  /** Hands the next message to the chat's newest query. */
  emit(msg: Record<string, unknown>): void;
  /** Ends the newest query's stream, or makes it throw. */
  finish(error?: Error): void;
  /** The user messages the chat pushed into the newest query's prompt so far. */
  prompts(): Promise<string[]>;
  /** The ids the chat gave its user messages, across every query. */
  promptIds(): Promise<string[]>;
  closed: number;
  interrupted: number;
  /** What Claude Code answers to a Stop, given what the chat asked for. */
  onInterrupt: (options?: { cancelQueued?: boolean }) => Promise<unknown>;
  /** What Claude Code answers when asked to take a message back. */
  onCancel: (id: string) => Promise<unknown>;
  /** Claude Code takes the next messages in only once this settles. */
  takesIn: Promise<void> | null;
  /** Claude Code answers the next model switches only once this settles. */
  takesModel: Promise<void> | null;
  /** Whether the stream ends as the chat closes the query. */
  endsOnClose: boolean;
  /** The models the chat asked Claude to switch to. */
  modelsSet: Array<string | undefined>;
  /** How many of the next model switches Claude Code refuses. */
  refuseModels: number;
  /** The flag settings the chat applied to Claude Code, in order. */
  flagSettings: Array<Record<string, unknown>>;
  query: (args: Recorded) => unknown;
}

export function fakeQuery(account: unknown = {}, models: unknown[] = []): FakeQuery {
  const calls: Recorded[] = [];
  const ids: string[] = [];
  const streams: Array<{ queue: Array<IteratorResult<unknown> | Error>; waiting: ((r: IteratorResult<unknown> | Error) => void) | null; seen: string[] }> = [];
  const fake: FakeQuery = {
    calls,
    closed: 0,
    interrupted: 0,
    onInterrupt: async () => undefined,
    onCancel: async () => false,
    takesIn: null,
    takesModel: null,
    endsOnClose: true,
    modelsSet: [],
    refuseModels: 0,
    flagSettings: [],
    emit: (msg) => push({ value: msg, done: false }),
    finish: (error) => push(error ?? { value: undefined, done: true }),
    async prompts() {
      await new Promise((r) => setTimeout(r, 0));
      return streams.at(-1)!.seen;
    },
    async promptIds() {
      await new Promise((r) => setTimeout(r, 0));
      return ids;
    },
    query: (args) => {
      calls.push(args);
      const stream = { queue: [] as Array<IteratorResult<unknown> | Error>, waiting: null as ((r: IteratorResult<unknown> | Error) => void) | null, seen: [] as string[] };
      streams.push(stream);
      void (async () => {
        for await (const m of args.prompt) {
          await fake.takesIn;
          stream.seen.push((m as { message: { content: string } }).message.content);
          ids.push((m as { uuid?: string }).uuid ?? '');
        }
      })();
      const next = () => new Promise<IteratorResult<unknown>>((resolve, reject) => {
        const settle = (r: IteratorResult<unknown> | Error) => (r instanceof Error ? reject(r) : resolve(r));
        const queued = stream.queue.shift();
        if (queued) settle(queued);
        else stream.waiting = settle;
      });
      return {
        next,
        [Symbol.asyncIterator]() { return this; },
        return: async () => ({ value: undefined, done: true }),
        close: () => { fake.closed += 1; if (fake.endsOnClose) push({ value: undefined, done: true }); },
        accountInfo: async () => account,
        interrupt: async (options?: { cancelQueued?: boolean }) => {
          fake.interrupted += 1;
          return fake.onInterrupt(options);
        },
        cancelAsyncMessage: async (id: string) => fake.onCancel(id),
        supportedModels: async () => models,
        setModel: async (model?: string) => {
          await fake.takesModel;
          if (fake.refuseModels > 0) {
            fake.refuseModels -= 1;
            throw new Error('Claude Code could not switch the model.');
          }
          fake.modelsSet.push(model);
        },
        applyFlagSettings: async (settings: Record<string, unknown>) => { fake.flagSettings.push(settings); },
      };
    },
  };
  function push(r: IteratorResult<unknown> | Error) {
    const stream = streams.at(-1)!;
    if (stream.waiting) {
      const w = stream.waiting;
      stream.waiting = null;
      w(r);
    } else stream.queue.push(r);
  }
  return fake;
}

/** Lets the chat's consumer loop catch up with what the fake emitted. */
export const settle = () => new Promise((r) => setTimeout(r, 5));
