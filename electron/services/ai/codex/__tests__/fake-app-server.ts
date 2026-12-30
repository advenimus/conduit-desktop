// A `codex app-server` process whose answers a test picks, for what a recording cannot show. It acts as
// the real one was seen to: resuming a thread this connection still follows ignores the new settings.

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import readline from 'node:readline';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- wire messages the tests read as they find them
type Msg = Record<string, any>;

interface Thread {
  /** The environment its tool server was started with. */
  toolEnv: Record<string, string>;
  followed: boolean;
  turns: Array<{ id: string; status: string; items: Msg[] }>;
}

export class FakeAppServer extends EventEmitter {
  static readonly started: FakeAppServer[] = [];
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly pid = undefined;
  exitCode: number | null = null;
  signalCode: string | null = null;
  readonly requests: Msg[] = [];
  readonly threads = new Map<string, Thread>();
  /** Requests it takes and never answers; `all`: it hangs. */
  readonly unanswered = new Set<string>();
  /** It ignores that its input closed. */
  stuck = false;

  constructor() {
    super();
    FakeAppServer.started.push(this);
    const lines = readline.createInterface({ input: this.stdin });
    lines.on('line', (line) => this.receive(JSON.parse(line)));
    lines.on('close', () => {
      if (!this.stuck) this.exit();
    });
  }

  kill(): boolean {
    this.signalCode = 'SIGKILL';
    this.exit();
    return true;
  }

  get gone(): boolean {
    return this.exitCode !== null || this.signalCode !== null;
  }

  /** The params of every request it got for `method`, in order. */
  sent(method: string): Msg[] {
    return this.requests.filter((r) => r.method === method).map((r) => r.params);
  }

  endTurn(threadId: string, status = 'completed'): void {
    const turn = this.threads.get(threadId)!.turns.at(-1)!;
    turn.status = status;
    this.write({ method: 'turn/completed', params: { threadId, turn: { id: turn.id, status } } });
  }

  /** Asks to run a tool of Conduit's, as Codex does before each call. */
  asksForTool(threadId: string, requestId: number): void {
    this.write({ id: requestId, method: 'mcpServer/elicitation/request', params: { threadId, serverName: 'conduit_app', _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'entry_list', tool_params: {} } } });
  }

  /** Answers the latest request it got for `method`, which it was told not to. */
  answer(method: string, result: Msg = {}): void {
    this.write({ id: this.requests.filter((r) => r.method === method).at(-1)!.id, result });
  }

  private exit(): void {
    if (!this.gone) this.exitCode = 0;
    this.stdout.end();
    setImmediate(() => this.emit('close'));
  }

  private write(msg: Msg): void {
    if (!this.gone) this.stdout.write(`${JSON.stringify(msg)}\n`);
  }

  private receive(msg: Msg): void {
    this.requests.push(msg);
    if (msg.method === undefined || msg.id === undefined) return;
    const result = this.resultOf(msg.method, msg.params);
    if (this.unanswered.has(msg.method) || this.unanswered.has('all')) return;
    if (typeof result === 'string') this.write({ id: msg.id, error: { code: -32600, message: result } });
    else this.write({ id: msg.id, result });
  }

  private opened(id: string, params: Msg, turns: Thread['turns']): Msg {
    const known = this.threads.get(id);
    if (!known?.followed) {
      const [, server] = Object.entries(params.config as Msg).find(([key, value]) => /^mcp_servers\.[^.]+$/.test(key) && value.env)!;
      this.threads.set(id, { toolEnv: server.env, followed: true, turns: known?.turns ?? turns });
    }
    return { thread: { id }, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: { type: 'readOnly', networkAccess: false }, instructionSources: [] };
  }

  private resultOf(method: string, params: Msg): Msg | string {
    const thread = this.threads.get(params?.threadId);
    switch (method) {
      case 'config/read':
        return { config: { mcp_servers: {} } };
      case 'thread/start':
        return this.opened(`thread-${this.threads.size + 1}`, params, []);
      case 'thread/resume':
        return this.opened(params.threadId, params, []);
      case 'thread/fork': {
        const turns = thread!.turns.map((t) => (t.status === 'inProgress' ? { ...t, status: 'interrupted' } : t));
        const end = params.lastTurnId ? turns.findIndex((t) => t.id === params.lastTurnId) + 1 : turns.length;
        return this.opened(`thread-${this.threads.size + 1}`, params, turns.slice(0, end));
      }
      case 'thread/unsubscribe':
        if (thread) thread.followed = false;
        return { status: 'unsubscribed' };
      case 'thread/turns/list':
        return { data: [...(thread?.turns ?? [])].reverse() };
      case 'turn/start': {
        const id = `${params.threadId}-turn-${thread!.turns.length + 1}`;
        thread!.turns.push({ id, status: 'inProgress', items: [{ type: 'userMessage', clientId: null, content: params.input }] });
        return { turn: { id } };
      }
      case 'turn/interrupt':
        return thread!.turns.at(-1)?.status === 'inProgress' ? {} : 'no active turn to interrupt';
      default:
        return {};
    }
  }
}
