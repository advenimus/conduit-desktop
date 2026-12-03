// The stand-in remote of the pairing suite: it stands in for a phone. It joins the relay with a
// user's session for a link, sends and receives frames, and pairs with a host exactly as the phone
// does (docs/PAIRING.md), on the app's own handshake modules. The chat requests are added by the
// change that builds them.

import WebSocket from 'ws';
import { FRAME_HANDSHAKE_ONE, handshakeFrame, openFrame, parseFrame, sealFrame } from '../../../electron/services/pairing/link-frame.ts';
import { generateKeyPair, HandshakeState } from '../../../electron/services/pairing/noise.ts';
import {
  cancelMessage,
  confirmMessage,
  decodeOffer,
  deviceNameFrom,
  PAIRING_PATTERN,
  pairingCode,
  pairingPrologue,
  parseLinkMessage,
  phoneHello,
} from '../../../electron/services/pairing/pairing-protocol.ts';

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

/**
 * A phone that scanned `qr` (the text of the host's QR code) and joined the relay on that pairing as
 * `jwt`'s user. `hello()` sends the first handshake message and returns the code the phone shows;
 * `confirm()` and `cancel()` answer it; `nextMessage()` reads what the host sends after.
 */
export async function scanAndJoin(relayUrl, { jwt, qr, name = 'Stand-in iPhone' }) {
  const offer = decodeOffer(qr);
  const key = generateKeyPair();
  const remote = await connectStandInRemote(relayUrl, { jwt, host: offer.hostId, link: offer.pairingId });
  let transport = null;
  let helloFrame = null;
  let lastSent = null;
  const send = (frame) => {
    lastSent = frame;
    remote.send(frame);
  };
  return {
    offer,
    publicKey: key.publicKey,
    remote,
    hostName: null,
    async hello({ timeoutMs } = {}) {
      const hs = new HandshakeState({
        pattern: PAIRING_PATTERN,
        initiator: true,
        prologue: pairingPrologue(offer.pairingId),
        s: key,
        rs: offer.hostLinkPublic,
        psks: [offer.secret],
      });
      helloFrame = handshakeFrame(FRAME_HANDSHAKE_ONE, hs.writeMessage(phoneHello(name)));
      send(helloFrame);
      const reply = await remote.nextFrame({ timeoutMs });
      this.hostName = deviceNameFrom(hs.readMessage(parseFrame(reply).body), 'host');
      transport = hs.split();
      return pairingCode(transport.handshakeHash);
    },
    confirm: () => send(sealFrame(transport.send, confirmMessage())),
    cancel: () => send(sealFrame(transport.send, cancelMessage())),
    /** Sends the last frame again, byte for byte, as a relay replaying it would. */
    resendLast: () => remote.send(lastSent),
    resendHello: () => remote.send(helloFrame),
    async nextMessage({ timeoutMs } = {}) {
      return parseLinkMessage(openFrame(transport.receive, await remote.nextFrame({ timeoutMs })));
    },
    close: () => remote.close(),
  };
}
