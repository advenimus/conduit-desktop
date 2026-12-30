// Newline-delimited JSON-RPC with a `codex app-server` process over its stdin and stdout: requests with
// their answers, notifications, and the requests Codex sends back. Codex's lines carry the user's
// prompts, replies and tool output, so none of their text is written to the app log; Codex's stderr is
// not read at all (the process starts with it ignored), as Claude Code's is not.

import type { Readable, Writable } from 'node:stream';
import readline from 'node:readline';
import type { ServerRequestReply } from './codex-server-requests.js';

type Params = Record<string, unknown>;

/** Every request Conduit sends is answered at once (a reply streams through notifications). */
const REQUEST_TIMEOUT_MS = 60_000;

const INTERNAL_ERROR = -32603;

export class CodexRpcError extends Error {}

/** Codex answered the request with a no, so it did not do it; any other failure leaves that open. */
export class CodexRefusal extends CodexRpcError {}

/** The parts of the `codex app-server` process the link uses: its stdin and stdout, never its stderr. */
export interface CodexProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  on(event: 'error', listener: (err: Error) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
}

interface Pending {
  method: string;
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface CodexRpcHandlers {
  notification(method: string, params: Params): void;
  /** Codex's own request; a tool approval is answered once the user or the chat's rules decide, with no time limit. */
  serverRequest(method: string, params: Params, id: number | string): ServerRequestReply | Promise<ServerRequestReply>;
  /** The process is gone; every open request has been rejected. */
  exit(): void;
}

export class CodexRpc {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closed = false;
  private linesRead = 0;

  constructor(private readonly child: CodexProcess, private readonly handlers: CodexRpcHandlers) {
    readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => this.receive(line));
    child.stdin.on('error', () => this.end('Codex closed its input'));
    child.on('error', (err) => this.end(`Codex could not start: ${err.message}`));
    child.on('close', () => this.end('Codex stopped'));
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  /** Grows with every line Codex writes, whatever it is about. */
  get heard(): number {
    return this.linesRead;
  }

  request(method: string, params: Params): Promise<unknown> {
    if (this.closed) return Promise.reject(new CodexRpcError('Codex stopped'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CodexRpcError(`Codex did not answer "${method}" in time`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { method, resolve, reject, timer });
      this.write({ id, method, params });
    });
  }

  notify(method: string): void {
    this.write({ method });
  }

  /** Closes Codex's input, which ends the app-server. */
  close(): void {
    if (!this.closed) this.child.stdin.end();
  }

  private write(msg: Record<string, unknown>): void {
    if (!this.closed && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private receive(line: string): void {
    this.linesRead++;
    let msg: { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: unknown } };
    try {
      msg = JSON.parse(line);
    } catch {
      console.warn(`[codex] a line that is not JSON (${line.length} characters)`);
      return;
    }
    const params = (msg.params ?? {}) as Params;
    if (typeof msg.method === 'string' && msg.id !== undefined) {
      void this.answer(msg.method, params, msg.id as number | string);
    } else if (typeof msg.method === 'string') {
      this.handlers.notification(msg.method, params);
    } else if (typeof msg.id === 'number') {
      this.settle(msg.id, msg.error ? new CodexRefusal(String(msg.error.message ?? 'Codex refused the request')) : null, msg.result);
    }
  }

  private async answer(method: string, params: Params, id: number | string): Promise<void> {
    let reply: ServerRequestReply;
    try {
      reply = await this.handlers.serverRequest(method, params, id);
    } catch (err) {
      console.warn(`[codex] could not answer "${method}":`, err);
      reply = { error: { code: INTERNAL_ERROR, message: `Conduit could not answer "${method}"` } };
    }
    this.write({ id, ...reply });
  }

  private settle(id: number, error: Error | null, result: unknown): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (error) pending.reject(error);
    else pending.resolve(result);
  }

  private end(why: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const [id] of this.pending) this.settle(id, new CodexRpcError(why), undefined);
    this.handlers.exit();
  }
}
