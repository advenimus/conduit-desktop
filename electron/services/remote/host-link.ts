/**
 * This computer's side of one paired phone's chat link: the session (link-session.ts), the requests
 * it carries (remote-request.ts) and the chats they reach (remote-chats.ts), the chats the phone
 * watches, and one action log entry per request, naming the phone. A message, new chat or answer sent
 * again under an id already acted on gets the first answer and is not acted on twice, across
 * reconnects. Each waiting question the phone is shown carries an offer this link made; an answer is
 * taken only with an offer that binds it to its question and call and has not expired, and an
 * always-ask allow only with the phone key's signature over that offer (remote-approvals.ts); then
 * it goes through the desktop's own answer path. Every request that acts does so once per id
 * (REQUEST_KINDS in remote-request.ts); session pictures come only while watched (session-pictures.ts).
 * Requests are served as they come, side by side, except a watch and its stop: those about the same
 * chat, or the same session's picture, are served in the order they came, so a stop always ends the
 * watch it follows. Every watch belongs to the session it was made in and ends with it.
 */

import { randomBytes } from 'node:crypto';
import type { Choice } from '../approval-queue.js';
import type { LinkRecord } from '../pairing/host-pairing.js';
import { LinkSession } from './link-session.js';
import { parseRemoteRequest, READ_LIMIT_MAX, REMOTE_PROTOCOL, REQUEST_KINDS, type RemoteError, type RemoteRequest } from './remote-request.js';
import { RemoteChatNotFound, RemoteNeedsUnlock, type RemoteChatEvent, type RemoteChats, type RemoteChatWatch, type RemoteQuestion } from './remote-chats.js';
import { ApprovalOffers, type RemoteAnswer } from './remote-approvals.js';
import type { ChatActionRequest, MemoryRequest, RewindAndPictureRequest, ScheduledRequest } from './remote-request.js';
import type { RemoteScheduled } from './remote-scheduled.js';
import { PICTURE_WATCH_MAX, SessionPictures } from './session-pictures.js';
import { PHONE_MESSAGE_MAX_BYTES } from './remote-wire.js';
import { monotonicNow } from '../monotonic-clock.js';

/** The largest message, joined from parts, a phone may send: a long message to an agent fits with room. */
export const REMOTE_MESSAGE_MAX_BYTES = 1024 * 1024;
export const WATCH_MAX = 4;
/** How many acted-on request ids are remembered, so a request sent again after a drop is answered, not repeated. */
const REMEMBERED_MAX = 200;
const LOGGED_NAME_RE = /^[a-z._]{1,64}$/;
const SOMETHING_WENT_WRONG = 'Something went wrong on this computer.';
const OFFER_ID_BYTES = 16;
const OFFER_NONCE_BYTES = 32;
const RUN_ID_BYTES = 16;
const ALREADY_ANSWERED: RemoteError = { code: 'already_answered', message: 'Already answered.' };
const NOT_OFFERED: RemoteError = { code: 'bad_request', message: 'That choice is not offered for this question.' };
const NOT_THIS: RemoteError = { code: 'refused', message: 'That answer is not for this question.' };
const PLAN_NEEDED: RemoteError = { code: 'plan_needed', message: 'Reaching this computer from a phone is part of the Pro and Team plans.' };
const APP_ONLY: RemoteError = { code: 'refused', message: 'Open Conduit to do that.' };

export interface RemoteActionEntry {
  readonly remoteName: string | null;
  readonly request: string;
  readonly chatId: string | null;
  readonly result: 'ran' | 'refused' | 'failed';
  readonly errorCode: string | null;
  readonly at: number;
  readonly durationMs: number;
  /** The choice a question was answered with from the phone. */
  readonly answer?: Choice;
}

export interface HostLinkDeps {
  chats: RemoteChats;
  scheduled: RemoteScheduled;
  /** Frames for the phone, through the relay. */
  send(frames: Buffer[]): void;
  log(entry: RemoteActionEntry): void;
  /** The link's account is the one signed in here. */
  signedIn(): boolean;
  /** The account's plan includes pairing now; a lapsed plan keeps the pairing but serves nothing. */
  planAllows(): Promise<boolean>;
  /** Wall time, for the times written in action records and signed offers. */
  now(): number;
  /** A clock that only moves forward, for spans (monotonic-clock.ts). */
  clock?(): number;
  /** The phone opened a session or sent a request. */
  onUsed?(): void;
  /** The phone's message reached this chat, or started it. */
  wrote?(chatId: string): void;
  /**
   * This link carries a notification's short look at the host (the relay's lookup lane), not the
   * phone app: it only ever reads one question, never what would answer it.
   */
  lookup?: boolean;
}

type Reply = { readonly v: number; readonly re: string; readonly ok: true; readonly result: unknown } | { readonly v: number; readonly re: string; readonly ok: false; readonly error: RemoteError };

/** When a request came: the wall time its record shows, and the forward-only clock its duration is read on. */
interface Started {
  readonly at: number;
  readonly clock: number;
}

interface Outcome {
  readonly reply: Reply;
  readonly chatId: string | null;
  readonly answer?: Choice;
  /** Runs once the reply is sent, in the same session. */
  readonly after?: () => void;
}

class Refused extends Error {
  constructor(readonly error: RemoteError) {
    super(error.message);
  }
}

const ok = (id: string, result: unknown): Reply => ({ v: REMOTE_PROTOCOL, re: id, ok: true, result });
const failed = (id: string, error: RemoteError): Reply => ({ v: REMOTE_PROTOCOL, re: id, ok: false, error });
const TOO_LARGE: RemoteError = { code: 'failed', message: 'This is too large to send to a phone. Open it on the computer.' };

/** The reply as sent: one larger than a phone takes would end the session, so it is refused instead. */
function sendable(reply: Reply): Reply {
  return Buffer.byteLength(JSON.stringify(reply), 'utf8') <= PHONE_MESSAGE_MAX_BYTES ? reply : failed(reply.re, TOO_LARGE);
}

/** What went wrong, in words fit for the phone: the chat's own message, never a system error's. */
function errorOf(err: unknown): RemoteError {
  if (err instanceof Refused) return err.error;
  if (err instanceof RemoteChatNotFound) return { code: 'not_found', message: err.message };
  if (err instanceof RemoteNeedsUnlock) return { code: 'needs_unlock', message: err.message };
  const plain = err instanceof Error && !('code' in err) && err.message !== '';
  return { code: 'failed', message: plain ? err.message : SOMETHING_WENT_WRONG };
}

const SESSION_ENDED: RemoteError = { code: 'refused', message: 'The session ended.' };
const PICTURES_FULL: RemoteError = { code: 'refused', message: `Watch at most ${PICTURE_WATCH_MAX} session pictures at once.` };

/** Why a watch cannot start at `from` in a chat of `total` events, or null. */
function fromRefusal(from: number, total: number): RemoteError | null {
  if (from > total) return { code: 'bad_request', message: 'The chat has fewer events than that.' };
  if (total - from > READ_LIMIT_MAX) return { code: 'bad_request', message: 'Read the chat first, then watch it from its end.' };
  return null;
}

/**
 * The thing a request sets up or tears down, for requests that do: a chat's watch or a session's
 * picture. Requests about the same one are served in the order they came, so a stop is never served
 * before the watch it stops; any other request goes at once.
 */
function laneOf(request: RemoteRequest): string | null {
  switch (request.t) {
    case 'chat.watch':
    case 'chat.unwatch':
      return `chat\u0000${request.chatId}`;
    case 'session.watch':
    case 'session.unwatch':
      return `picture\u0000${request.sessionId}`;
    default:
      return null;
  }
}

const resultOf = (reply: Reply): RemoteActionEntry['result'] =>
  reply.ok ? 'ran' : reply.error.code === 'not_found' || reply.error.code === 'failed' ? 'failed' : 'refused';

export class HostLink {
  private readonly session: LinkSession;
  /** Bumped whenever a session opens or ends, so nothing of an earlier session reaches a later one. */
  private generation = 0;
  private readonly watches = new Map<string, RemoteChatWatch>();
  private readonly remembered = new Map<string, Promise<Outcome>>();
  private readonly offers: ApprovalOffers;
  private readonly pictures: SessionPictures;
  /** The last request still being served in each lane (laneOf). */
  private readonly lanes = new Map<string, Promise<void>>();

  private readonly clock: () => number;
  /**
   * Names this link's memory of the ids it acted on, which starts empty with each HostLink: every
   * session open tells the phone, so it sends a request that acts again only into the memory that
   * may hold it (docs/REMOTE_LINK.md, Sent again after a drop).
   */
  readonly run = randomBytes(RUN_ID_BYTES).toString('base64url');

  constructor(private readonly link: LinkRecord, private readonly deps: HostLinkDeps) {
    this.clock = deps.clock ? () => deps.clock!() : monotonicNow;
    this.session = new LinkSession(link, REMOTE_MESSAGE_MAX_BYTES, Buffer.from(JSON.stringify({ run: this.run }), 'utf8'));
    this.offers = new ApprovalOffers({
      now: () => deps.now(),
      clock: () => this.clock(),
      newId: () => randomBytes(OFFER_ID_BYTES).toString('base64url'),
      newNonce: () => randomBytes(OFFER_NONCE_BYTES).toString('base64url'),
      linkId: link.linkId,
      approvalKey: link.approvalKey,
    });
    this.pictures = new SessionPictures({
      take: (chatId, sessionId, maxWidth) => deps.chats.sessionPicture(chatId, sessionId, maxWidth),
      push: (message) => this.push(message),
      active: () => this.session.open && deps.signedIn(),
    });
  }

  get open(): boolean {
    return this.session.open;
  }

  /** Takes one frame from the relay; resolves once every request it completed is answered. */
  async receive(frame: Uint8Array): Promise<void> {
    const step = this.session.receive(frame);
    if (step.opened || step.ended) this.reset();
    if (step.opened || step.messages.length > 0) this.deps.onUsed?.();
    if (step.send.length > 0) this.deps.send(step.send);
    await Promise.all(step.messages.map((m) => this.serve(m, this.generation)));
  }

  /** The relay link left: the session is gone with it. */
  drop(): void {
    this.session.end();
    this.reset();
  }

  /** The chat list changed: an open session is told, and asks again. */
  changed(): void {
    this.push({ v: REMOTE_PROTOCOL, t: 'chats.changed' });
  }

  /** The host's state changed (a vault opened or locked here): an open session is told, and asks again. */
  hostChanged(): void {
    this.push({ v: REMOTE_PROTOCOL, t: 'host.changed' });
  }

  /** Ends every watch of the session, which stays open: as when the account's plan lapsed. */
  stopWatches(): void {
    for (const watch of this.watches.values()) watch.stop();
    this.watches.clear();
    this.pictures.stopAll();
  }

  private reset(): void {
    this.generation += 1;
    this.stopWatches();
  }

  private push(message: object, generation = this.generation): void {
    if (generation !== this.generation) return;
    const frames = this.session.seal(message);
    if (frames.length > 0) this.deps.send(frames);
  }

  private async serve(message: Record<string, unknown>, generation: number): Promise<void> {
    const parsed = parseRemoteRequest(message);
    const at: Started = { at: this.deps.now(), clock: this.clock() };
    if (!parsed.ok) {
      const name = typeof message.t === 'string' && LOGGED_NAME_RE.test(message.t) ? message.t : 'unknown';
      this.record(name, null, 'refused', parsed.error.code.toUpperCase(), at);
      if (parsed.id !== null) this.push(failed(parsed.id, parsed.error), generation);
      return;
    }
    const lane = laneOf(parsed.request);
    if (lane === null) return this.serveRequest(parsed.request, generation, at);
    const served = (this.lanes.get(lane) ?? Promise.resolve()).then(() => this.serveRequest(parsed.request, generation, at));
    const done = served.catch(() => undefined);
    this.lanes.set(lane, done);
    void done.then(() => {
      if (this.lanes.get(lane) === done) this.lanes.delete(lane);
    });
    return served;
  }

  private async serveRequest(request: RemoteRequest, generation: number, at: Started): Promise<void> {
    const key = `${request.t}\u0000${request.id}`;
    const actsOnce = REQUEST_KINDS[request.t] === 'acts';
    const known = actsOnce ? this.remembered.get(key) : undefined;
    if (known) {
      this.push(sendable((await known).reply), generation);
      return;
    }
    const running = this.outcome(request, generation);
    if (actsOnce) this.remember(key, running);
    const outcome = await running;
    const reply = sendable(outcome.reply);
    this.record(request.t, outcome.chatId, resultOf(reply), reply.ok ? null : reply.error.code.toUpperCase(), at, outcome.answer);
    this.push(reply, generation);
    if (generation === this.generation) outcome.after?.();
  }

  private remember(key: string, outcome: Promise<Outcome>): void {
    this.remembered.set(key, outcome);
    if (this.remembered.size > REMEMBERED_MAX) this.remembered.delete(this.remembered.keys().next().value as string);
  }

  private record(request: string, chatId: string | null, result: RemoteActionEntry['result'], errorCode: string | null, started: Started, answer?: Choice): void {
    try {
      const entry = { remoteName: this.link.remoteName, request, chatId, result, errorCode, at: started.at, durationMs: this.clock() - started.clock };
      this.deps.log(answer === undefined ? entry : { ...entry, answer });
    } catch (err) {
      console.warn('[remote] could not write an action record', { name: err instanceof Error ? err.name : 'Error' });
    }
  }

  private async outcome(request: RemoteRequest, generation: number): Promise<Outcome> {
    const chatId = 'chatId' in request ? request.chatId : null;
    try {
      if (!this.deps.signedIn()) throw new Refused({ code: 'refused', message: 'Sign in on this computer to reach its chats.' });
      if (!(await this.deps.planAllows())) throw new Refused(PLAN_NEEDED);
      // The plan check can outlast a sign-out, removal or session replacement.
      if (generation !== this.generation || !this.deps.signedIn()) throw new Refused(SESSION_ENDED);
      return await this.act(request, generation);
    } catch (err) {
      return { reply: failed(request.id, errorOf(err)), chatId };
    }
  }

  private async act(request: RemoteRequest, generation: number): Promise<Outcome> {
    const { chats } = this.deps;
    if (this.deps.lookup) return this.lookAt(request);
    switch (request.t) {
      case 'host.info':
        return { reply: ok(request.id, await chats.info(request.recheck)), chatId: null };
      case 'host.summary': {
        const summary = await chats.summary();
        return { reply: ok(request.id, { ...summary, needsYou: summary.needsYou.map((q) => this.offered(q)) }), chatId: null };
      }
      case 'chats.list': {
        const list = await chats.list();
        return { reply: ok(request.id, { ...list, needsYou: list.needsYou.map((q) => this.offered(q)) }), chatId: null };
      }
      case 'question.get': {
        const question = await chats.question(request.requestId);
        if (!question) throw new Refused(ALREADY_ANSWERED);
        return { reply: ok(request.id, this.offered(question)), chatId: question.chat?.id ?? null };
      }
      case 'question.answer':
        return this.answer(request.id, request.reply);
      case 'chat.read':
        return { reply: ok(request.id, await chats.read(request.chatId, request.before, request.limit)), chatId: request.chatId };
      case 'chat.send': {
        const result = request.queue ? await chats.submit(request.chatId, request.text) : await chats.send(request.chatId, request.text);
        this.deps.wrote?.(request.chatId);
        return { reply: ok(request.id, result ?? {}), chatId: request.chatId };
      }
      case 'chat.stop':
        await chats.stop(request.chatId);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.start': {
        const started = await chats.start(request.start, request.text);
        this.deps.wrote?.(started.chatId);
        return { reply: ok(request.id, { chatId: started.chatId }), chatId: started.chatId };
      }
      case 'chat.watch':
        return this.watch(request, generation);
      case 'chat.unwatch':
        this.watches.get(request.chatId)?.stop();
        this.watches.delete(request.chatId);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.rewind_plan':
      case 'chat.rewind':
      case 'chat.picture':
      case 'chat.sessions':
      case 'session.watch':
      case 'session.unwatch':
        return this.rewindOrPicture(request, generation);
      case 'scheduled.list':
      case 'scheduled.set_paused':
      case 'scheduled.run_now':
        return this.scheduledChat(request);
      case 'chat.settings':
        return { reply: ok(request.id, await chats.settings(request.chatId)), chatId: request.chatId };
      case 'chat.set_model':
      case 'chat.set_effort':
      case 'chat.set_approval_mode':
      case 'chat.set_reach':
        await chats.change(request.chatId, request.change);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.continue':
      case 'chat.mark':
      case 'chat.switch_back':
      case 'chats.search':
        return this.chatAction(request);
      case 'chat.queue_remove':
        await chats.queueRemove(request.chatId, request.messageId);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.queue_send_now': {
        const sent = await chats.queueSendNow(request.chatId, request.messageId);
        this.deps.wrote?.(request.chatId);
        return { reply: ok(request.id, sent), chatId: request.chatId };
      }
      case 'memory.undo':
      case 'memory.keep':
      case 'memory.offer_decline':
        return this.memoryAnswer(request);
    }
  }

  private async chatAction(request: ChatActionRequest): Promise<Outcome> {
    const { chats } = this.deps;
    switch (request.t) {
      case 'chat.continue':
        await chats.continue(request.chatId);
        this.deps.wrote?.(request.chatId);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.mark':
        await chats.mark(request.chatId, request.mark);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.switch_back':
        await chats.switchBack(request.chatId, request.part);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chats.search':
        return { reply: ok(request.id, { hits: await chats.search(request.query) }), chatId: null };
    }
  }

  private async memoryAnswer(request: MemoryRequest): Promise<Outcome> {
    const { chats } = this.deps;
    switch (request.t) {
      case 'memory.undo':
        await chats.memoryUndo(request.chatId, request.noteId);
        break;
      case 'memory.keep':
        await chats.memoryKeep(request.chatId, request.noteId);
        break;
      case 'memory.offer_decline':
        await chats.declineMemoryOffer(request.chatId, request.offerId);
        break;
    }
    return { reply: ok(request.id, {}), chatId: request.chatId };
  }

  private async rewindOrPicture(request: RewindAndPictureRequest, generation: number): Promise<Outcome> {
    const { chats } = this.deps;
    switch (request.t) {
      case 'chat.rewind_plan':
        return { reply: ok(request.id, await chats.rewindPlan(request.chatId, request.messageId)), chatId: request.chatId };
      case 'chat.rewind':
        await chats.rewind(request.chatId, request.messageId, request.closeSessions);
        return { reply: ok(request.id, {}), chatId: request.chatId };
      case 'chat.picture':
        return { reply: ok(request.id, await chats.picture(request.chatId, request.index, request.image)), chatId: request.chatId };
      case 'chat.sessions':
        return { reply: ok(request.id, { sessions: await chats.sessions(request.chatId) }), chatId: request.chatId };
      case 'session.watch': {
        const { chatId, sessionId, maxWidth } = request;
        if (!this.pictures.roomFor(sessionId)) throw new Refused(PICTURES_FULL);
        const owned = await chats.sessions(chatId);
        if (!owned.some((s) => s.sessionId === sessionId)) throw new Refused({ code: 'not_found', message: 'This session is not one of this chat’s.' });
        if (generation !== this.generation) throw new Refused(SESSION_ENDED);
        // The slot is taken now, not once the reply is sent, so requests that came together keep to the cap.
        const start = this.pictures.hold(chatId, sessionId, maxWidth);
        if (!start) throw new Refused(PICTURES_FULL);
        return { reply: ok(request.id, {}), chatId, after: start };
      }
      case 'session.unwatch':
        this.pictures.unwatch(request.sessionId);
        return { reply: ok(request.id, {}), chatId: null };
    }
  }

  private async scheduledChat(request: ScheduledRequest): Promise<Outcome> {
    const { scheduled } = this.deps;
    switch (request.t) {
      case 'scheduled.list':
        return { reply: ok(request.id, { scheduled: await scheduled.list() }), chatId: null };
      case 'scheduled.set_paused':
        return { reply: ok(request.id, { scheduled: await scheduled.setPaused(request.scheduleId, request.paused) }), chatId: null };
      case 'scheduled.run_now': {
        const chatId = await scheduled.runNow(request.scheduleId);
        return { reply: ok(request.id, { chatId }), chatId };
      }
    }
  }

  /** A notification's look: the question it is about, without its call tag or an offer to answer it. */
  private async lookAt(request: RemoteRequest): Promise<Outcome> {
    if (request.t !== 'question.get') throw new Refused(APP_ONLY);
    const question = await this.deps.chats.question(request.requestId);
    if (!question) throw new Refused(ALREADY_ANSWERED);
    const { call: _call, ...shown } = question;
    return { reply: ok(request.id, shown), chatId: question.chat?.id ?? null };
  }

  private offered(question: RemoteQuestion) {
    const offer = this.offers.offer({ requestId: question.requestId, kind: question.kind, call: question.call, chatId: question.chat?.id ?? null });
    return { ...question, offer };
  }

  private async answer(id: string, reply: RemoteAnswer): Promise<Outcome> {
    const checked = this.offers.check(reply);
    if (!checked.ok) throw new Refused(checked.error);
    const by = { via: 'phone' as const, phone: this.link.remoteName, verified: checked.signed, linkId: this.link.linkId };
    const result = await this.deps.chats.answer(reply.requestId, reply.call, reply.answer, by);
    if (result === 'accepted') return { reply: ok(id, {}), chatId: checked.chatId, answer: reply.answer.choice };
    const error = result === 'not_waiting' ? ALREADY_ANSWERED : result === 'not_offered' ? NOT_OFFERED : NOT_THIS;
    return { reply: failed(id, error), chatId: checked.chatId };
  }

  private watchRefusal(chatId: string): RemoteError | null {
    return !this.watches.has(chatId) && this.watches.size >= WATCH_MAX ? { code: 'refused', message: `Watch at most ${WATCH_MAX} chats at once.` } : null;
  }

  private async watch({ id, chatId, from, queue }: Extract<RemoteRequest, { t: 'chat.watch' }>, generation: number): Promise<Outcome> {
    const full = this.watchRefusal(chatId);
    if (full) throw new Refused(full);
    const watch = await (queue ? this.deps.chats.watch(chatId, true) : this.deps.chats.watch(chatId));
    const total = watch.events.length;
    // The cap is checked again now: other watches may have been kept while this one opened.
    const refusal = generation !== this.generation ? SESSION_ENDED : (this.watchRefusal(chatId) ?? fromRefusal(from, total));
    if (refusal) {
      watch.stop();
      throw new Refused(refusal);
    }
    this.watches.get(chatId)?.stop();
    this.watches.set(chatId, watch);
    const event = (index: number, e: RemoteChatEvent) => ({ v: REMOTE_PROTOCOL, t: 'chat.event', chatId, index, event: e });
    return {
      reply: ok(id, { total }),
      chatId,
      after: () => {
        watch.events.slice(from).forEach((e, i) => this.push(event(from + i, e), generation));
        watch.listen((index, e) => this.push(event(index, e), generation));
        watch.listenQueue?.((list) => this.push({ v: REMOTE_PROTOCOL, t: 'chat.queue', chatId, ...list }, generation));
      },
    };
  }
}
