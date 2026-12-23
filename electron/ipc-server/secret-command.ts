/**
 * A stored secret typed for an agent may itself be a command, and the text was checked, and shown to
 * the user, with the secret's ref in it. So a secret is data: it brings no risky command, sends no
 * risky line that the text itself does not send, and beside a risky command it stays inside the word
 * it is put in, so the command the user saw is the one that runs.
 */

import { commandRisks, type RiskPlace, type RiskReason } from '../services/ai/command-risk.js';
import { joinParts, staysInWord } from '../services/ai/command-words.js';
import { hasRefs, parseRefs, replaceRefs } from '../services/secrets/secret-refs.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { checked, requestRisk, type RequestRisk } from './request-classes.js';
import { EMPTY_LINE, SECRET, isHidden, readingsOf, runOf, type TypedLine, type TypingRequest } from './typed-lines.js';

/** A request with its secrets filled in. */
export interface FilledRequest extends TypingRequest {
  /** The value of each ref in its text, in their order: the very ones that go out. */
  readonly filledIn?: readonly string[];
}

/** These say that Conduit cannot read a text, as it cannot read many a password. */
const NAMES_NO_COMMAND: ReadonlySet<RiskReason> = new Set<RiskReason>(['unreadable', 'not_checked']);

const ENTER = '\r';

/** One character of the private use area stands for each ref while a text is read, to tell where its value goes. */
const FIRST_HOLE = 0xe000;
const HOLES = /[\ue000-\uf8ff]/g;
const MAX_HOLES = 6400;

const SHORT_NAME = /(?<![\p{L}\p{N}_.-])\p{L}{2}(?![\p{L}\p{N}_.-])/gu;
/** Where a short name, here `\0`, is a command with something to act on. */
const ACTS = [
  /\0(?:[^\S\r\n]|\$\{?IFS)/, // rm -rf x
  /(["'`])\0\1[^\S\r\n]/, // "rm" -rf x
  /[{,]\0,/, // {rm,-rf,x}
  /\0\(["'$]/, // ri($_)
  /(?:[\s|]|IFS\}?)["'`\\]*\0["'`]*(?:[\s;&|)]|$)/, // curl x | sh, xargs rm
  /(?:^|[\r\n])["'`\\]*\0["'`]*(?:\s|$)/, // rm alone: its words may follow later
];
/** How far around a short name is read. */
const NEAR = 12;

/** The text without the short names in a run of symbols: one random password in a thousand holds an `rm` or `rd`, which would take nothing away. */
function withoutScraps(text: string): string {
  return text.replace(SHORT_NAME, (name, at: number) => {
    const end = at + name.length;
    const near = `${text.slice(Math.max(at - NEAR, 0), at)}\0${text.slice(end, end + NEAR)}`;
    return ACTS.some((pattern) => pattern.test(near)) ? name : SECRET.repeat(name.length);
  });
}

/** Whether no line of a value holds both a blank and a short name, as in a password or a key file. */
function mayHoldScraps(value: string): boolean {
  return value.split(/[\r\n]+/).every((line) => !/\s/.test(line) || line.search(SHORT_NAME) < 0);
}

const KEY_FILE = /^-----BEGIN [A-Z\d ]+-----\r?\n(?:(?:[A-Za-z\d+/=]*|-----(?:BEGIN|END) [A-Z\d ]+-----)(?:\r?\n|$))+$/;

function textOf({ payload = {} }: TypingRequest): string {
  if (Array.isArray(payload.data)) return Buffer.from(payload.data as number[]).toString('utf8');
  return String(payload.command ?? payload.text ?? '');
}

function withText({ type, payload = {} }: TypingRequest, text: string): TypingRequest {
  if (Array.isArray(payload.data)) return { type, payload: { ...payload, data: [...Buffer.from(text)] } };
  return { type, payload: { ...payload, [typeof payload.command === 'string' ? 'command' : 'text']: text } };
}

const inHole = (hole: string, values: readonly string[]): string => values[hole.charCodeAt(0) - FIRST_HOLE];
const fill = (template: string, values: readonly string[]): string => template.replace(HOLES, (hole) => inHole(hole, values));
const withoutHoles = (text: string): string => text.replace(HOLES, SECRET);

/** For each place in the text with its values, its place in the text with one character for each value. */
function ownPlaces(parts: readonly string[], values: readonly string[]): number[] {
  const places: number[] = [];
  let own = 0;
  parts.forEach((part, i) => {
    for (let k = 0; k < part.length; k += 1) places.push(own++);
    if (i === values.length) return;
    for (let k = 0; k < values[i].length; k += 1) places.push(own);
    own += 1;
  });
  return places;
}

const placeKey = (kind: RiskReason, at: number): string => `${kind} ${at}`;

/** What is wrong with the secrets of a request, as the agent is told; null when they are data. */
function wrongWith(request: TypingRequest, filled: FilledRequest, line: TypedLine, found: RequestRisk | null): string | null {
  const values = (filled.filledIn ?? []).map(withoutHoles);
  const goesOut = withoutHoles(textOf(filled));
  let refs = 0;
  const template = replaceRefs(withoutHoles(textOf(request)), () => String.fromCharCode(FIRST_HOLE + refs++));
  if (refs > MAX_HOLES || hasRefs(goesOut) || fill(template, values) !== goesOut) return NOT_CHECKED;

  const before = { ...line, text: withoutHoles(line.text) };
  const runs = (text: string, typedBefore: TypedLine = before) => runOf(withText(request, text), typedBefore);
  const read = values.every(mayHoldScraps) ? withoutScraps : (text: string) => text;
  const commandsIn = (text: string, typed?: boolean): RiskPlace[] => commandRisks(read(text), typed).filter(({ kind }) => !NAMES_NO_COMMAND.has(kind));

  for (const value of values) {
    const alone = runs(value + ENTER, EMPTY_LINE);
    if (alone === null) continue;
    if (isHidden(alone)) return brings('unreadable');
    const [risk] = readingsOf(alone).flatMap((text) => commandsIn(text, alone.typed));
    if (risk) return brings(risk.kind);
  }

  /** The lines of a key file are no commands. */
  const keysAsWords = values.map((value) => (KEY_FILE.test(value) ? SECRET : value));

  /** `asked`: what the user is asked about in the agent's own text, whose command the values must leave as it is, also when nothing risky would be left. */
  const wrongWhenSent = (end: string, asked: RiskReason | null): string | null => {
    const inPlace = asked === null ? values : keysAsWords;
    const run = runs(fill(template, inPlace) + end);
    if (run === null) return null;
    const lines = readingsOf(run);
    const risks = lines.map((text) => commandsIn(text, run.typed));
    const first = risks.find((some) => some.length > 0)?.[0].kind ?? null;
    if (asked === null) return first && brings(first);
    const kind = first ?? asked;
    const own = runs(template + end);
    const ownLines = own === null ? [] : readingsOf(own);
    if (ownLines.length !== lines.length) return breaksOut(kind);
    for (const [i, ownLine] of ownLines.entries()) {
      const parts = ownLine.split(HOLES);
      const inside = (ownLine.match(HOLES) ?? []).map((hole) => inHole(hole, inPlace));
      if (joinParts(parts, inside) !== lines[i] || !staysInWord(parts, inside)) return breaksOut(kind);
      const known = new Set(commandRisks(joinParts(parts, inside.map(() => SECRET)), run.typed).map((risk) => placeKey(risk.kind, risk.at)));
      const places = ownPlaces(parts, inside);
      const added = risks[i].find((risk) => !known.has(placeKey(risk.kind, places[risk.at])));
      if (added) return brings(added.kind);
    }
    return null;
  };

  const now = wrongWhenSent('', found?.reason ?? null);
  if (now !== null || request.type === 'TerminalExecute') return now;
  // Keys may leave text on the line, for an Enter in the value or in a later request.
  const later = requestRisk(withText(request, textOf(request) + ENTER), null, line);
  const sendsLine = values.some((value) => runs(value, EMPTY_LINE) !== null);
  if (sendsLine && later !== null && later.text.trimEnd() !== found?.text.trimEnd()) return brings(later.reason);
  return wrongWhenSent(ENTER, later?.reason ?? null);
}

const ASK_THE_USER = 'Do not try it another way; ask the user to type the secret or run the command.';
const NOT_CHECKED = `Conduit could not check what the stored secret does here. ${ASK_THE_USER}`;
const brings = (kind: RiskReason): string =>
  `The stored secret would bring in or send a risky command here (${kind}), which the text you sent does not show. ${ASK_THE_USER}`;
const breaksOut = (kind: RiskReason): string =>
  `The stored secret would not stay one word here, and the text has a risky command in it (${kind}). Put the ref in quotes, or in the other kind if it is in quotes already, or send it in a request of its own.`;

/**
 * Refuses `filled`, the request with its secrets filled in, unless they are data in it. `found` is the
 * risk the gate found in the request, which the user was asked about; it is read only when needed.
 */
export function secretCommandRefusal(request: TypingRequest, filled: FilledRequest, line: TypedLine, found: () => RequestRisk | null): IpcResponse | null {
  if (filled.payload === request.payload || parseRefs(textOf(request)).length === 0) return null;
  if (runOf(withText(request, ENTER), EMPTY_LINE) === null) return null;
  const wrong = checked(() => wrongWith(request, filled, line, found()), NOT_CHECKED);
  return wrong === null ? null : errorResponse('SECRET_IS_COMMAND', `Nothing was sent. ${wrong}`);
}
