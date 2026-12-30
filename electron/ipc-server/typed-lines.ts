/**
 * What requests typed into each session that no Enter has sent yet, so a line typed in parts is
 * checked whole before the part that sends it. Only requests are read here: what the user types,
 * what the prompt already held and what Tab fills in are not seen.
 */

import { anyRefRegex, endsInRef, hasRefs, replaceRefs } from '../services/secrets/secret-refs.js';
import { sessionKey } from '../services/session-record.js';
import { RDP_INPUT } from './rdp-input-turns.js';
import { secretUseOf } from './typed-secrets.js';

export interface TypingRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

/** Stands between the texts of two requests: a program may have taken the first, as a pager takes a `q`. */
const PART = '\x01';
/** Stands where a line may have been cleared or go on after an Enter, and for a key that a program or a remote screen took. */
const UNSURE = '\0';
/** Stands for a command from the shell's history: nobody but the shell knows its text. */
const RECALLED = '\x02';
/** Stands where a key moved the cursor: what is typed next may go into the text before it. */
const MOVED = '\x03';
/** The same where the cursor went to the start of the line. */
const AT_START = '\x04';
/** Stands where a key may have changed the text before it. */
const CHANGED = '\x05';
const MARKS = /[\0-\x05]+/g;
const MARK = /[\0-\x05]/;
const ANY_MOVED = /[\x03\x04]/;
const TYPED = /[^\0-\x05]/;
/** Any mark but the one between two requests. */
const EDITED = /[\0\x02-\x05]/;

/** The end of a line that goes on in the next one, in bash, cmd or PowerShell. A second backtick on the line would end a pair, not the line. */
const GOES_ON_BELOW = /[\\^`](?:\r\n?|\n)(?<!`[^`\r\n]*`(?:\r\n?|\n))/g;

/** Stands for a stored secret wherever a line is read. */
export const SECRET = '_';

/** The longest typed line kept and checked. A line with marks is checked twice, so it is shorter than the longest command. */
const MAX_LINE_CHARS = 100_000;

/** Text on a session's line, with marks where Conduit cannot tell what became of it. */
export interface TypedLine {
  readonly text: string;
  /** How many characters it is over the longest line: more than none, and it is not checked. */
  readonly over?: number;
  /** It went out as keys, at least in part: a shell swaps `!ls` in it for a command from its history. */
  readonly typed?: true;
  /** A ref in it went out as it stands, label and all. */
  readonly refsAsTyped?: true;
  /** A full-screen program has the terminal: its keys recall and edit no command. */
  readonly inProgram?: boolean;
}

export const EMPTY_LINE: TypedLine = Object.freeze({ text: '' });

/** A line typed over several requests, `over` already before this one. */
function measured(text: string, over = 0, refsAsTyped?: true): TypedLine {
  return { text, typed: true, over: over + Math.max(0, text.length - MAX_LINE_CHARS), ...(refsAsTyped && hasRefs(text) && { refsAsTyped }) };
}

/** The texts a line may be, each ref in them one word: all of the line as one, or each piece on its own. */
export function readingsOf({ text, refsAsTyped }: TypedLine): readonly string[] {
  // What looks like a ref with a mark in it came in two requests, so nothing was filled in.
  const own = replaceRefs(text, (ref) => (MARK.test(ref) ? ref : SECRET));
  return (refsAsTyped ? [own, text] : [own]).flatMap((one) => {
    const joined = one.replace(MARKS, '');
    const pieces = joined === one ? [one] : [joined, one.replace(MARKS, '\n')];
    const onOneLine = joined.replace(GOES_ON_BELOW, '');
    return onOneLine === joined ? pieces : [...pieces, onOneLine];
  });
}

/** Keys that end a pager. Many a pager shows no full screen, so Conduit cannot tell that one is open. */
const ENDS_PAGER = /^(?:[qQ]|ZZ)/gm;

/** A text as the shell reads it when a pager takes the first key of its lines; null when none of them ends a pager. */
export function afterPager(text: string): string | null {
  const rest = text.replace(ENDS_PAGER, '');
  return rest === text ? null : rest;
}

/** Whether only the shell knows what the line says: it holds a command from the history, or keys changed its text or moved to where the rest was typed. */
export function isHidden({ text }: TypedLine): boolean {
  if (text.includes(RECALLED)) return true;
  return text.split(/[\n\0]/).some((line) => {
    const start = line.search(TYPED);
    if (start < 0) return false;
    const typed = line.slice(start);
    const moved = typed.search(ANY_MOVED);
    return typed.includes(CHANGED) || (moved >= 0 && TYPED.test(typed.slice(moved)));
  });
}

/** Whether keys among the text may have put more into the line, as Tab does on a remote screen. */
export function isEdited({ text }: TypedLine): boolean {
  return EDITED.test(text);
}

/** The line as a question shows it. */
export function shownText({ text, over = 0 }: TypedLine): string {
  const shown = text
    .replace(/^[\0\x01\x03-\x05]+/, '')
    .replaceAll(RECALLED, '[from history]')
    .replace(MARKS, (marks) => (marks.includes(UNSURE) ? '\n' : marks === PART ? '' : '[edit key]'))
    .trimStart();
  return over === 0 ? shown : `${shown} [more text is left out here] `;
}

interface Reading {
  /** What the request runs, with what was typed before it; null when it sends no line. */
  readonly run: TypedLine | null;
  /** What is on the line after it. */
  readonly rest: TypedLine;
}

/** A run of plain text, an escape sequence, or one control key. */
const KEYS = /[^\x00-\x1f\x7f]+|\x1b(?:\[[0-?]*[ -/]*[@-~]|O[ -~]|[<._])|[\s\S]/g;
const CONTROL = /^[\x00-\x1f\x7f]/;
/** Enter, also as the number keys send it, and Ctrl+O, which runs the line in bash. */
const ENTERS: ReadonlySet<string> = new Set(['\r', '\n', '\x1bOM', '\x0f']);
/** Ends a line whose command goes on in the next one, in bash, PowerShell or cmd: a pipe, or a mark that is not part of it. */
const GOES_ON = /(?:\||([\\`^]))\s*$/;

const CTRL_C = '\x03';
/** Clears the line in some shells, and only what is before the cursor in bash. */
const CTRL_U = '\x15';
/** Ctrl+E, Ctrl+L and the marks around a paste: they leave the text and a cursor at its end as they are. */
const NO_CHANGE: ReadonlySet<string> = new Set(['\x05', '\x0c', '\x1b[200~', '\x1b[201~']);
/** Arrow up, also with Ctrl, Page up, Alt+<, Ctrl+P and Ctrl+R, which fetch a command from the history, Alt+. and Alt+_, which fetch its last word, and Ctrl+Y and Ctrl+_, which put back a cleared one. */
const RECALLS: ReadonlySet<string> = new Set(['\x1b[A', '\x1bOA', '\x1b[1;5A', '\x1b[5~', '\x1b<', '\x1b.', '\x1b_', '\x10', '\x12', '\x19', '\x1f']);
/** Ctrl+A and Home. */
const TO_START: ReadonlySet<string> = new Set(['\x01', '\x1b[H', '\x1bOH', '\x1b[1~']);
const CTRL_K = '\x0b';
/** Ctrl+B, Ctrl+F, Escape, which comes before the letter of an Alt key, and all other keys of more than one character but Delete: they take no text away. */
const MOVES = /^(?:[\x02\x06\x1b]|\x1b(?!\[3[;~]).+)$/;
/** Keys that may end a full-screen program: q, ZZ, Enter, Ctrl+C, Ctrl+D, Ctrl+X and Ctrl+Z. */
const LEAVES = /[qQ]|ZZ|^[\r\n\x03\x04\x18\x1a]$/;
const ERASES: ReadonlySet<string> = new Set(['\x7f', '\b']);

/** Named keys of a remote screen, as terminal keys. Any other named key may do anything to the text: UNSURE. */
const PRESSED: ReadonlyMap<string, string> = new Map([
  ['enter', '\r'],
  ['return', '\r'],
  ['numpadenter', '\r'],
  ['backspace', '\x7f'],
  ['space', ' '],
]);
/** With Ctrl held, these are Enter in a terminal on the remote screen. */
const CTRL_ENTERS: ReadonlySet<string> = new Set(['m', 'j']);
const CTRL: ReadonlySet<string> = new Set(['ctrl', 'control']);
/** Control characters that are no key of a remote screen: there, Ctrl+C is a press with a modifier, and it copies. */
const NO_KEY = /[^\P{Cc}\t\r\n]/gu;

/** A key press on a remote screen, as terminal keys. Its Enter counts whatever is held with it, and when it only goes down. */
function pressOf({ key, modifiers, action }: Record<string, unknown>): string {
  if (typeof key !== 'string' || action === 'up') return '';
  const name = key.toLowerCase();
  const typed = [...key].length === 1 ? key.replace(NO_KEY, UNSURE) : (PRESSED.get(name) ?? UNSURE);
  const held = (Array.isArray(modifiers) ? modifiers : []).map((modifier) => String(modifier).toLowerCase());
  if (ENTERS.has(typed) || (CTRL_ENTERS.has(name) && held.some((modifier) => CTRL.has(modifier)))) return '\r';
  return held.every((modifier) => modifier === 'shift') ? typed : UNSURE;
}

/** Whether the text of a request holds a ref that nothing fills in. */
function sendsRefs(request: TypingRequest, text: string): boolean {
  return hasRefs(text) && secretUseOf(request) === null;
}

/** The value goes out in place of a ref, so a control character in its label is no key and no mark. */
function withPlainLabels(request: TypingRequest, text: string): string {
  return sendsRefs(request, text) ? text : replaceRefs(text, (ref) => ref.replace(/\p{Cc}/gu, ''));
}

/** The keys a request sends into its session; null for a request that types none. */
function keysOf(request: TypingRequest): string | null {
  const { type, payload = {} } = request;
  switch (type) {
    case 'TerminalWrite':
    case 'TerminalSendKeys':
      return Array.isArray(payload.data) ? withPlainLabels(request, Buffer.from(payload.data as number[]).toString('utf8')) : '';
    case 'RdpType':
    case 'VncType':
      return typeof payload.text === 'string' ? withPlainLabels(request, payload.text).replace(NO_KEY, UNSURE) : '';
    case 'RdpSendKey':
    case 'VncSendKey':
      return pressOf(payload);
    default:
      return null;
  }
}

/** Takes the last character off the text after its first `from` pieces, or adds `changed` where only the session knows which one goes. */
function erase(text: string[], from: number, changed: string): void {
  while (text.length > from) {
    const last = text.pop() as string;
    const end = last.slice(-1);
    if (endsInRef(last) || ANY_MOVED.test(end)) return void text.push(last, changed);
    if (end !== PART && MARK.test(end)) return void text.push(last);
    if (last.length > 1) text.push(last.slice(0, -1));
    if (!last.endsWith(PART)) return;
  }
}

/** The mark for a key that leaves the line as only the shell knows it. */
function markOf(key: string): string {
  if (TO_START.has(key)) return AT_START;
  return MOVES.test(key) ? MOVED : CHANGED;
}

/** `elsewhere`: a full-screen program or a remote screen takes the keys, so they edit no command. */
function readKeys(keys: string, line: TypedLine, elsewhere: boolean, refsAsTyped?: true): Reading {
  const text: string[] = line.text === '' ? [] : [line.text];
  /** How many pieces of `text` an Enter sent. */
  let sent = 0;
  /** Where in `text` the line starts: at its earlier lines when it goes on over several. */
  let start = 0;
  let over = line.over ?? 0;
  let sentOver = 0;
  let added = false;
  let unsure = /[\0\x03-\x05]/.test(line.text);
  let inProgram = elsewhere;
  const add = (piece: string): void => {
    if (!added && text.length > sent) text.push(PART);
    added = true;
    text.push(piece);
  };
  for (const [key] of keys.matchAll(KEYS)) {
    if (LEAVES.test(key)) inProgram = false;
    if (ENTERS.has(key)) {
      const last = text.at(-1) ?? '';
      const mark = GOES_ON.exec(last);
      if (mark?.[1]) text[text.length - 1] = last.slice(0, mark.index);
      const goesOn = mark !== null;
      text.push(goesOn ? UNSURE : '\n');
      sent = text.length;
      sentOver = Math.max(sentOver, over);
      if (!goesOn) {
        start = sent;
        over = 0;
      }
      unsure = goesOn;
    } else if (key === CTRL_C || (key === CTRL_U && !unsure)) {
      text.length = sent;
      start = sent;
      over = 0;
      unsure = false;
    } else if (ERASES.has(key)) {
      erase(text, sent, elsewhere ? UNSURE : CHANGED);
    } else if (key === '\t' || !CONTROL.test(key)) {
      add(key);
    } else if (!inProgram && RECALLS.has(key)) {
      add(RECALLED);
    } else if (key === CTRL_K && text.at(-1)?.endsWith(AT_START)) {
      // All of the line is gone, in a shell that knows both keys.
      text[text.length - 1] = text[text.length - 1].slice(0, -1) + UNSURE;
    } else if (!NO_CHANGE.has(key)) {
      add(elsewhere ? UNSURE : markOf(key));
      unsure = true;
    }
  }
  const rest = measured(text.slice(start).join(''), over, refsAsTyped);
  return {
    run: sent === 0 ? null : measured(text.slice(0, sent).join(''), sentOver, refsAsTyped),
    rest: { ...rest, text: rest.text.slice(0, MAX_LINE_CHARS) },
  };
}

/** The request read after `line`; null when it types nothing. */
function readingOf(request: TypingRequest, line: TypedLine): Reading | null {
  if (request.type === 'TerminalExecute') {
    if (typeof request.payload?.command !== 'string') return null;
    const command = withPlainLabels(request, request.payload.command);
    return { run: line.text === '' ? { text: command } : measured(`${line.text}\n${command}`, line.over, line.refsAsTyped), rest: EMPTY_LINE };
  }
  const keys = keysOf(request);
  if (keys === null) return null;
  const elsewhere = line.inProgram === true || !request.type.startsWith('Terminal');
  return readKeys(keys, line, elsewhere, sendsRefs(request, keys) ? true : line.refsAsTyped);
}

/**
 * The request as far as it was typed when its caller left in the middle of its text (caller-left.ts);
 * null for every other answer. What went out of a filled in secret is not known, and neither is what
 * came after it.
 */
function typedPartOf(request: TypingRequest, response: Answered | undefined): TypingRequest | null {
  const typed = (response?.payload as { typed?: unknown } | undefined)?.typed;
  const text = request.payload?.text;
  if (response?.type !== 'Error' || typeof typed !== 'number' || typeof text !== 'string') return null;
  const beforeRef = hasRefs(text) && !sendsRefs(request, text) ? [...text.slice(0, anyRefRegex().exec(text)?.index)].length : Infinity;
  const known = [...text].slice(0, Math.min(typed, beforeRef)).join('');
  return { ...request, payload: { ...request.payload, text: typed > beforeRef ? `${known}${UNSURE}` : known } };
}

/** What the request runs when `line` was typed before it; null when it runs nothing. */
export function runOf(request: TypingRequest, line: TypedLine): TypedLine | null {
  return readingOf(request, line)?.run ?? null;
}

export interface TypedLinesState {
  readonly mcpConnections: { get(sessionId: string): object | undefined };
  readonly terminalManager: { isFullScreen(sessionId: string): boolean; isCommandGoingOut(sessionId: string): boolean };
}

function sessionIdOf({ payload = {} }: TypingRequest): string | null {
  const id = payload.session_id ?? payload.connection_id;
  return typeof id === 'string' ? id : null;
}

/** What stands for the open session the request acts in (sessionKey); undefined when it names none. */
export function sessionOf(request: TypingRequest, state: Pick<TypedLinesState, 'mcpConnections'>): object | undefined {
  const id = sessionIdOf(request);
  const record = id === null ? undefined : state.mcpConnections.get(id);
  return record && sessionKey(record);
}

/** Whether the request sends keys that recall or edit a command, unless a program takes them. */
function pressesKeys(request: TypingRequest): boolean {
  return (keysOf(request) ?? '').search(NO_KEY) >= 0;
}

/** Answers that say nothing went out. After any other error a part of the input may have. */
const NOT_SENT: ReadonlySet<unknown> = new Set(['CHAT_ENDED', 'CALLER_GONE', 'COMMAND_CHANGED', 'SESSION_BUSY', 'SCREEN_BUSY', 'UNSUPPORTED_SHELL', 'INVALID_ARGUMENT', 'SESSION_NOT_FOUND', 'NOT_FOUND', 'NOT_CONNECTED']);

const VNC_INPUT = ['VncType', 'VncSendKey', 'VncClick', 'VncMouseMove', 'VncMouseDrag', 'VncMouseScroll'];

/** Also what brings another page or tab in front: the next text goes there. */
const WEB_INPUT = [
  'WebSessionType', 'WebSessionSendKey', 'WebSessionFillInput', 'WebSessionExecuteJs',
  'WebSessionClick', 'WebSessionClickElement', 'WebSessionMouseMove', 'WebSessionMouseDrag', 'WebSessionMouseScroll',
  'WebSessionNavigate', 'WebSessionReload', 'WebSessionGoBack', 'WebSessionGoForward',
  'WebSessionCreateTab', 'WebSessionCloseTab', 'WebSessionSwitchTab',
];

/** Requests that put something into a session. Reading, a screenshot and a resize do not. */
export const AGENT_INPUT: ReadonlySet<string> = new Set(['TerminalWrite', 'TerminalSendKeys', 'TerminalExecute', ...RDP_INPUT, ...VNC_INPUT, ...WEB_INPUT]);

/** Input that may act some time after it was asked for: a command waits for the shell, RDP input for its turn, a page script for what it likes. */
const goesOutLater = (type: string): boolean => type === 'TerminalExecute' || type === 'WebSessionExecuteJs' || RDP_INPUT.has(type);

interface Answered {
  readonly type: string;
  readonly payload?: unknown;
}

function nothingSent(response: Answered | undefined): boolean {
  return NOT_SENT.has((response?.payload as { code?: unknown } | undefined)?.code);
}

/** One request's input on its way into the session. */
interface Going {
  /** The line after it, given the line before it. */
  read: (line: TypedLine) => TypedLine;
  /** The line after it, as the requests before it stand now. */
  after: TypedLine;
  done: boolean;
  readonly isCommand: boolean;
  /** The command had not begun when it was last looked at. */
  waited?: boolean;
  /** Its place in the count of what agents sent into the session. */
  readonly count: number;
}

/** What requests sent into one session and typed on its line. One that turns out not to be sent leaves no trace, whatever went out after it. */
class SessionLine {
  /** The line after every request whose answer is known, up to the first that is still on its way. */
  private settled = EMPTY_LINE;
  private going: readonly Going[] = [];
  /** The count at the last input that went out; none that was refused. */
  out: number;

  constructor(private readonly nextCount: () => number) {
    this.out = nextCount();
  }

  /** The count at the last input that went out or is on its way. */
  get inputs(): number {
    return Math.max(this.out, ...this.going.filter((input) => !input.done).map((input) => input.count));
  }

  /** Counts a command again when it has begun since the last look: a question may have been shown while it waited. */
  lookAtCommand(isGoingOut: () => boolean): void {
    const command = this.going.find((input) => input.isCommand && !input.done);
    if (!command) return;
    const waits = isGoingOut();
    if (command.waited && !waits) this.out = this.nextCount();
    command.waited = waits;
  }

  now(): TypedLine {
    return this.going.at(-1)?.after ?? this.settled;
  }

  add(read: Going['read'], isCommand: boolean): Going {
    const input: Going = { isCommand, read, after: read(this.now()), done: false, count: this.nextCount() };
    this.going = [...this.going, input];
    return input;
  }

  /** `response`: undefined when the request failed with no answer. `ran`: how the line reads once the input ran, when only that moves it. */
  answered(input: Going, response: Answered | undefined, ran: Going['read'] | null, wentOutLater: boolean): void {
    // Counted again when it went out later: a question may have been shown in between.
    if (!nothingSent(response)) this.out = Math.max(this.out, wentOutLater ? this.nextCount() : input.count);
    const isLast = this.going.at(-1) === input;
    const sent = response?.type === 'Success';
    // Text typed after an input that failed in the middle was checked with it on the line, so it stays there.
    const leavesNothing = !sent && (isLast || nothingSent(response));
    const at = this.going.indexOf(input);
    if (leavesNothing) this.going = this.going.filter((other) => other !== input);
    else if (sent && isLast && ran) input.read = ran;
    input.done = true;
    if (leavesNothing || input.read === ran) this.readAgainFrom(at);
    while (this.going[0]?.done) {
      this.settled = this.going[0].after;
      this.going = this.going.slice(1);
    }
  }

  /** Only a part of the input went out, and it stays on the line: `read` gives the line after that part. */
  partSent(input: Going, read: Going['read'], wentOutLater: boolean): void {
    input.read = read;
    this.readAgainFrom(this.going.indexOf(input));
    this.answered(input, { type: 'Success' }, null, wentOutLater);
  }

  private readAgainFrom(at: number): void {
    let line = this.going[at - 1]?.after ?? this.settled;
    for (const input of this.going.slice(at)) line = input.after = input.read(line);
  }
}

export class TypedLines {
  /** By `sessionKey`: a line stays when its session gets a new owner, goes when it ends, and a new session under an old id starts empty. */
  private readonly lines = new WeakMap<object, SessionLine>();
  /** One count for all sessions, so a new session under an old id is always past an answer given for the old one. */
  private counted = 0;

  private lineOf(session: object): SessionLine {
    const line = this.lines.get(session) ?? new SessionLine(() => ++this.counted);
    this.lines.set(session, line);
    return line;
  }

  /** What was typed into the request's session and not sent yet, and whether a program has its screen now. */
  before(request: TypingRequest, state: TypedLinesState): TypedLine {
    const session = sessionOf(request, state);
    const line = (session && this.lines.get(session)?.now()) ?? EMPTY_LINE;
    const id = sessionIdOf(request);
    return id !== null && pressesKeys(request) && state.terminalManager.isFullScreen(id) ? { ...line, inProgram: true } : line;
  }

  /**
   * How far the count of what agents sent into the request's session is. When it is higher after a
   * question than before it, the session is no longer as the user saw it. `out`: leaves out what is
   * still on its way.
   */
  inputs(request: TypingRequest, state: TypedLinesState, { out = false } = {}): number {
    const session = sessionOf(request, state);
    if (!session) return 0;
    const line = this.lineOf(session);
    line.lookAtCommand(() => state.terminalManager.isCommandGoingOut(sessionIdOf(request) ?? ''));
    return out ? line.out : line.inputs;
  }

  /**
   * Runs `send` and moves the session's line on, only if it was sent. Keys go out in this same turn,
   * so the line moves at once: another request may send it while this one waits for the output. A
   * command is typed once the shell is ready, so the line it sends goes when the command has run,
   * unless more was typed meanwhile.
   */
  async send<R extends Answered>(request: TypingRequest, state: TypedLinesState, send: () => Promise<R>): Promise<R> {
    const session = sessionOf(request, state);
    const { inProgram } = this.before(request, state);
    if (!session || !AGENT_INPUT.has(request.type)) return send();
    const line = this.lineOf(session);
    const isCommand = request.type === 'TerminalExecute';
    const readOf = (typed: TypingRequest) => (before: TypedLine): TypedLine => readingOf(typed, { ...before, inProgram })?.rest ?? before;
    const read = readOf(request);
    const input = line.add(isCommand ? (before) => before : read, isCommand);
    let response: R | undefined;
    try {
      response = await send();
      return response;
    } finally {
      const part = typedPartOf(request, response);
      if (part) line.partSent(input, readOf(part), goesOutLater(request.type));
      else line.answered(input, response, isCommand ? read : null, goesOutLater(request.type));
    }
  }
}

export const typedLines = new TypedLines();
