// A small DevTools Protocol client for one page of the packaged test copy. The packaged app turns off
// Node's inspector, so the soak drives only what a page can do: the renderer's own IPC calls and DOM.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

const CALL_TIMEOUT_MS = 60_000;

/** The DevTools websocket of the first page whose URL passes `match`, once one exists. */
export async function findPage(port, match, { timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const page = (await res.json()).find((t) => t.type === 'page' && match(t.url));
      if (page) return page;
    } catch {
      // The app is still starting.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no page matching ${match} on DevTools port ${port} within ${timeoutMs / 1000} s`);
}

/** Connects to a page. `onEvent(method, params)` sees every protocol event. */
export async function connectPage(wsUrl, { onEvent = () => {} } = {}) {
  const ws = new WebSocket(wsUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  let nextId = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.id !== undefined) {
      const waiter = pending.get(msg.id);
      pending.delete(msg.id);
      if (!waiter) return;
      if (msg.error) waiter.reject(new Error(`${waiter.method}: ${msg.error.message}`));
      else waiter.resolve(msg.result);
    } else {
      onEvent(msg.method, msg.params);
    }
  });
  ws.on('close', () => {
    for (const w of pending.values()) w.reject(new Error(`${w.method}: page connection closed`));
    pending.clear();
  });

  function send(method, params = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs / 1000} s`));
      }, timeoutMs);
      pending.set(id, {
        method,
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Runs `fn(arg)` in the page and returns its (awaited) value. */
  async function evaluate(fn, arg, opts) {
    const expression = `(${fn})(${JSON.stringify(arg ?? null)})`;
    const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, opts);
    if (out.exceptionDetails) throw new Error(`page threw: ${out.exceptionDetails.exception?.description ?? out.exceptionDetails.text}`);
    return out.result.value;
  }

  /** The renderer's own IPC call `channel`; throws with the app's message when it fails. */
  async function invoke(channel, args, opts) {
    const res = await evaluate(async ({ channel, args }) => {
      try {
        return { ok: true, value: await window.electron.invoke(channel, args) };
      } catch (err) {
        return { ok: false, error: String(err?.message ?? err) };
      }
    }, { channel, args }, opts);
    if (!res.ok) throw new Error(`${channel} failed: ${res.error}`);
    return res.value;
  }

  return {
    send,
    evaluate,
    invoke,
    get open() {
      return ws.readyState === WebSocket.OPEN;
    },
    close: () => ws.close(),
  };
}
