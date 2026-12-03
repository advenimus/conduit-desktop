// PLACEHOLDER remote for the pairing suite: it stands in for a paired phone. Today it only joins the
// relay with a user's session for a link and sends and receives opaque frames. Pairing (QR, short
// code, per-link keys) and the chat requests are added by the changes that build them.

import WebSocket from 'ws';

const DEFAULT_TIMEOUT_MS = 5_000;

export class RelayRefused extends Error {
  constructor(status) {
    super(`the relay refused the link with HTTP ${status}`);
    this.name = 'RelayRefused';
    this.status = status;
  }
}

/** `${relayUrl}/link?host=…&link=…&role=…`, the address a link socket opens. */
export function linkUrl(relayUrl, { host, link, role }) {
  const url = new URL(`${relayUrl}/link`);
  url.searchParams.set('host', host);
  url.searchParams.set('link', link);
  url.searchParams.set('role', role);
  return url.href;
}

/**
 * Joins the relay as `role` (a remote unless told otherwise) on `link` of `host`, with `jwt` as the
 * session. Rejects with RelayRefused (its `status`) when the relay answers the upgrade with an error.
 */
export async function connectStandInRemote(relayUrl, { jwt, host, link, role = 'remote' }) {
  const headers = jwt ? { authorization: `Bearer ${jwt}` } : {};
  const socket = new WebSocket(linkUrl(relayUrl, { host, link, role }), { headers });
  const queued = [];
  const waiting = [];
  const controls = [];
  let closed = null;
  let onClosed;
  const closedPromise = new Promise((resolve) => (onClosed = resolve));

  socket.on('message', (data, isBinary) => {
    if (!isBinary) {
      controls.push(JSON.parse(data.toString()));
      return;
    }
    const frame = new Uint8Array(Buffer.isBuffer(data) ? data : Buffer.concat(data));
    const next = waiting.shift();
    if (next) next.resolve(frame);
    else queued.push(frame);
  });
  socket.on('close', (code, reason) => {
    closed = { code, reason: reason.toString() };
    onClosed(closed);
    for (const w of waiting.splice(0)) w.reject(new Error(`the relay closed the link (${code} ${closed.reason})`));
  });

  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('unexpected-response', (_req, res) => {
      res.resume();
      socket.terminate();
      reject(new RelayRefused(res.statusCode));
    });
    socket.once('error', (err) => reject(new Error(`the relay could not be reached (${err.message})`)));
  });
  socket.on('error', () => {});

  return {
    send(bytes) {
      socket.send(bytes, { binary: true });
    },
    /** Sends a fresh session over the open link. */
    refresh(freshJwt) {
      socket.send(JSON.stringify({ type: 'refresh', jwt: freshJwt }));
    },
    /** The next frame from the other side; rejects after `timeoutMs` with nothing received. */
    nextFrame({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
      if (queued.length > 0) return Promise.resolve(queued.shift());
      if (closed) return Promise.reject(new Error(`the relay closed the link (${closed.code})`));
      return new Promise((resolve, reject) => {
        const entry = { resolve, reject };
        const timer = setTimeout(() => {
          waiting.splice(waiting.indexOf(entry), 1);
          reject(new Error(`no frame within ${timeoutMs} ms`));
        }, timeoutMs);
        entry.resolve = (f) => (clearTimeout(timer), resolve(f));
        entry.reject = (e) => (clearTimeout(timer), reject(e));
        waiting.push(entry);
      });
    },
    received: () => queued.length,
    controls: () => [...controls],
    /** The close code and reason once the relay or this side closed the link, else null. */
    closedWith: () => closed,
    whenClosed: () => closedPromise,
    close() {
      if (closed) return Promise.resolve();
      socket.close();
      return closedPromise.then(() => undefined);
    },
  };
}

/** The HTTP status the relay refuses a link with, or 'open' when it lets the link in (then closes it). */
export async function relayAnswer(relayUrl, target) {
  try {
    const remote = await connectStandInRemote(relayUrl, target);
    await remote.close();
    return 'open';
  } catch (err) {
    if (err instanceof RelayRefused) return err.status;
    throw err;
  }
}
