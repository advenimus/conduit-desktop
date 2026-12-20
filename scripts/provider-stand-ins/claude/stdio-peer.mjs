// The Claude Code side of the Agent SDK's stdio protocol: newline-delimited JSON. The host sends
// prompts (`user`), its own control requests and answers to ours (`control_response`).

import readline from 'node:readline';
import { randomUUID } from 'node:crypto';

const IGNORED = new Set(['control_cancel_request', 'keep_alive', 'update_environment_variables']);

export class StdioPeer {
  constructor({ input = process.stdin, output = process.stdout, onControl, onUnknown }) {
    this.output = output;
    this.onControl = onControl;
    this.onUnknown = onUnknown;
    this.prompts = [];
    this.promptWaiters = [];
    this.pending = new Map();
    this.ended = false;
    this.initRequest = new Promise((resolve) => (this.resolveInit = resolve));
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    lines.on('line', (line) => this.receive(line));
    lines.on('close', () => this.end());
  }

  receive(line) {
    if (line.trim() === '') return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      this.onUnknown(`a line that is not JSON: ${line.slice(0, 200)}`);
      return;
    }
    if (msg.type === 'user') {
      const waiter = this.promptWaiters.shift();
      if (waiter) waiter(msg);
      else this.prompts.push(msg);
    } else if (msg.type === 'control_request') {
      if (msg.request?.subtype === 'initialize') this.resolveInit(msg);
      else this.onControl(msg);
    } else if (msg.type === 'control_response') {
      const id = msg.response?.request_id;
      const waiter = this.pending.get(id);
      if (waiter) {
        this.pending.delete(id);
        waiter(msg.response);
      }
    } else if (!IGNORED.has(msg.type)) {
      this.onUnknown(`a message of type "${msg.type}"`);
    }
  }

  end() {
    this.ended = true;
    for (const w of this.promptWaiters.splice(0)) w(null);
    for (const [id, w] of this.pending) {
      this.pending.delete(id);
      w(null);
    }
  }

  /** The next prompt, or null once the host closed the input. */
  nextPrompt() {
    if (this.prompts.length > 0) return Promise.resolve(this.prompts.shift());
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve) => this.promptWaiters.push(resolve));
  }

  send(msg) {
    return new Promise((resolve) => this.output.write(`${JSON.stringify(msg)}\n`, () => resolve()));
  }

  respond(requestId, response) {
    return this.send({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
  }

  respondError(requestId, error) {
    return this.send({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error } });
  }

  /** Sends a control request and waits for the answer; null when the input closed first. */
  request(request, requestId = randomUUID()) {
    if (this.ended) return Promise.resolve(null);
    const answer = new Promise((resolve) => this.pending.set(requestId, resolve));
    void this.send({ type: 'control_request', request_id: requestId, request });
    return answer;
  }
}
