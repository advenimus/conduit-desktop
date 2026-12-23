// The stand-in remote of the pairing suite: it stands in for a phone. It joins the relay with a
// user's session for a link, sends and receives frames, pairs with a host exactly as the phone does
// (docs/PAIRING.md), and once paired opens sessions on its link and sends chat requests
// (docs/REMOTE_LINK.md), all on the app's own handshake and message modules.

import crypto from 'node:crypto';
import WebSocket from 'ws';
import { FRAME_HANDSHAKE_ONE, handshakeFrame, openFrame, parseFrame, sealFrame } from '../../../electron/services/pairing/link-frame.ts';
import { generateKeyPair, HandshakeState } from '../../../electron/services/pairing/noise.ts';
import {
  cancelMessage,
  confirmMessage,
  decodeOffer,
  deviceNameFrom,
  linkPrologue,
  PAIRING_PATTERN,
  pairingCode,
  pairingPrologue,
  parseLinkMessage,
  phoneHello,
} from '../../../electron/services/pairing/pairing-protocol.ts';
import { encodeMessage, MessageJoiner, PHONE_MESSAGE_MAX_BYTES } from '../../../electron/services/remote/remote-wire.ts';
import { signApproval } from '../../../electron/services/remote/approval-signature.ts';
import { relayToken } from './backend.mjs';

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
 * Joins the relay as `role` (a remote unless told otherwise) on `link` of `host`, with `token` (a
 * relay token, or a lookup's credential) as the bearer. Rejects with RelayRefused (its `status`) when
 * the relay answers the upgrade with an error.
 */
export async function connectStandInRemote(relayUrl, { token, host, link, role = 'remote' }) {
  const headers = token ? { authorization: `Bearer ${token}` } : {};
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
    /** Sends a fresh relay token over the open link. */
    refresh(freshToken) {
      socket.send(JSON.stringify({ type: 'refresh', token: freshToken }));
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

/** The raw public key (an uncompressed P-256 point) of a phone's approval key. */
const rawApprovalKey = (publicKey) => publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);

/**
 * A phone that scanned `qr` (the text of the host's QR code) and joined the relay on that pairing as
 * `user`, with a relay token it minted for that pairing (or the `token` it is given). `hello()` sends the first handshake message and returns the code the phone shows;
 * `confirm()` and `cancel()` answer it; `nextMessage()` reads what the host sends after. Where the
 * real phone makes its approval key in the Secure Enclave, the stand-in makes a software P-256 key;
 * `withApprovalKey: false` stands in for a phone from before approval keys.
 */
export async function scanAndJoin(relayUrl, { user, token: given, qr, name = 'Stand-in iPhone', withApprovalKey = true }) {
  const offer = decodeOffer(qr);
  const key = generateKeyPair();
  const approval = withApprovalKey ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }) : null;
  const token = given ?? (await relayToken(user, offer.pairingId));
  const remote = await connectStandInRemote(relayUrl, { token, host: offer.hostId, link: offer.pairingId });
  let transport = null;
  let helloFrame = null;
  let lastSent = null;
  const send = (frame) => {
    lastSent = frame;
    remote.send(frame);
  };
  return {
    offer,
    key,
    approval,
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
    confirm: () => send(sealFrame(transport.send, confirmMessage(approval ? rawApprovalKey(approval.publicKey) : undefined))),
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

const PEER_UP_TIMEOUT_MS = 30_000;
const REPLY_TIMEOUT_MS = 30_000;
const PUMP_WAIT_MS = 60 * 60_000;

/** What the phone keeps of a link once paired: from the QR code, its own key and the `linked` message. */
export function keptLink(phone, linked) {
  return {
    host: phone.offer.hostId,
    link: linked.linkId,
    hostPublic: phone.offer.hostLinkPublic,
    linkSecret: linked.linkSecret,
    key: phone.key,
    approvalKey: phone.approval?.privateKey ?? null,
  };
}

/**
 * The `sig` a paired phone sends to allow `question` (as the host listed it, with its offer) with
 * `choice`, made with its approval key. `key` signs in its place, as a different phone's would.
 */
export function signedAnswer(kept, question, choice, { key = kept.approvalKey } = {}) {
  return signApproval(key, {
    linkId: kept.link,
    requestId: question.requestId,
    call: question.call,
    offerId: question.offer.id,
    expiresAt: question.offer.expiresAt,
    nonce: question.offer.nonce,
    choice,
  });
}

async function untilPeerUp(remote, timeoutMs, seen) {
  const until = Date.now() + timeoutMs;
  while (remote.controls().filter((c) => c.type === 'peer' && c.state === 'up').length <= seen) {
    if (remote.closedWith()) throw new Error(`the relay closed the link (${remote.closedWith().code})`);
    if (Date.now() > until) throw new Error(`the host did not come up on the link within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * A paired phone opening a session on its link (`kept` from keptLink) with a relay token for it (or,
 * as a `lookup`, with the pairing's lookup credential as `token`): it joins the relay, waits for the host, says hello with the link secret and, once the host answers, sends
 * requests and hears pushes. `request(t, args)` resolves with the host's answer to it.
 */
export async function openLinkSession(relayUrl, { token, kept, peerTimeoutMs = PEER_UP_TIMEOUT_MS, role = 'remote' }) {
  const remote = await connectStandInRemote(relayUrl, { token, host: kept.host, link: kept.link, role });
  await untilPeerUp(remote, peerTimeoutMs, 0);
  const hs = new HandshakeState({
    pattern: PAIRING_PATTERN,
    initiator: true,
    prologue: linkPrologue(kept.link),
    s: kept.key,
    rs: kept.hostPublic,
    psks: [kept.linkSecret],
  });
  remote.send(handshakeFrame(FRAME_HANDSHAKE_ONE, hs.writeMessage()));
  hs.readMessage(parseFrame(await remote.nextFrame({ timeoutMs: REPLY_TIMEOUT_MS })).body);
  const transport = hs.split();
  const joiner = new MessageJoiner(PHONE_MESSAGE_MAX_BYTES);
  const waiting = new Map();
  const pushes = [];
  const received = [];
  const sentFrames = [];
  let n = 0;

  void (async () => {
    for (;;) {
      let frame;
      try {
        frame = await remote.nextFrame({ timeoutMs: PUMP_WAIT_MS });
      } catch {
        break;
      }
      let message;
      try {
        message = joiner.take(openFrame(transport.receive, frame));
      } catch {
        break;
      }
      if (!message) continue;
      received.push(message);
      const pending = typeof message.re === 'string' ? waiting.get(message.re) : undefined;
      if (pending) {
        waiting.delete(message.re);
        pending(message);
      } else pushes.push(message);
    }
    for (const [, pending] of waiting) pending(null);
  })();

  const sendMessage = (message) => {
    for (const plaintext of encodeMessage(message)) {
      const frame = sealFrame(transport.send, plaintext);
      sentFrames.push(frame);
      remote.send(frame);
    }
  };

  return {
    remote,
    pushes,
    /** Every whole message the host sent this session, answers and pushes, in order. */
    received,
    /** Sends request `t` and resolves with the host's answer ({ok, result} or {ok: false, error}); rejects when none comes. */
    request(t, args, { id = `sr${++n}`, timeoutMs = REPLY_TIMEOUT_MS } = {}) {
      const answer = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`no answer to ${t} within ${timeoutMs} ms`));
        }, timeoutMs);
        waiting.set(id, (m) => {
          clearTimeout(timer);
          if (m === null) reject(new Error(`the link closed before ${t} was answered`));
          else resolve(m);
        });
      });
      sendMessage({ v: 1, id, t, ...(args ? { args } : {}) });
      return answer;
    },
    /** Every frame this session sent, to send one again as a relay replaying it would. */
    sentFrames: () => [...sentFrames],
    resend: (frame) => remote.send(frame),
    /** Waits for a push `match` accepts; resolves with it. */
    async push(match, { timeoutMs = REPLY_TIMEOUT_MS } = {}) {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const found = pushes.find(match);
        if (found) return found;
        if (Date.now() > until) throw new Error(`no matching push within ${timeoutMs} ms`);
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    close: () => remote.close(),
  };
}
