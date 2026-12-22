/**
 * What makes a command risky, read from its text alone. A safety net for mistakes: it cannot see
 * inside a script file or a program's own code, and it does not stop an agent that hides a command.
 */

import {
  ANYWHERE,
  COMMAND_RULES,
  DECODERS,
  DISK_PATH,
  DOWNLOAD_CALL,
  DOWNLOADERS,
  IN_SESSION,
  KIND_BY_VERB,
  RISK_KINDS,
  RUNS_FILE,
  RUNS_INPUT,
  RUNS_INPUT_ALONE,
  RUNS_TEXT,
  TEXT_RULES,
  type CommandRule,
  type RiskKind,
} from './command-risk-rules.js';
import { NOTHING, programName, readCommands, withPlainBlanks, type Command, type HandsOn, type Word } from './command-words.js';

export type { RiskKind } from './command-risk-rules.js';

/** Why a command always asks: its kind of risk, or that the check itself broke. */
export type RiskReason = RiskKind | 'not_checked';

const KIND_BY_NAME: ReadonlyMap<string, RiskKind> = new Map(
  RISK_KINDS.flatMap((kind) => (ANYWHERE[kind] ?? []).map((name) => [name, kind] as const)),
);

interface ProgramRules {
  readonly rules: CommandRule[];
  /** Every subcommand of these rules, and what it starts with. */
  readonly subcommands: Set<string>;
}

const RULES_BY_PROGRAM = new Map<string, ProgramRules>();
for (const rule of COMMAND_RULES) {
  for (const program of rule.programs) {
    const known = RULES_BY_PROGRAM.get(program) ?? { rules: [], subcommands: new Set() };
    RULES_BY_PROGRAM.set(program, known);
    known.rules.push(rule);
    for (const subcommand of rule.subcommands ?? []) subcommand.split('+').forEach((_, i, parts) => known.subcommands.add(parts.slice(0, i + 1).join('+')));
  }
}

/** What a word may start with to count, such as `of=`. */
const STARTS: readonly string[] = [...new Set(COMMAND_RULES.flatMap(({ words = [], unless = [], unlessAlone = [] }) => [...words, ...unless, ...unlessAlone]))].filter((word) => /\w[=:-]$/.test(word));

const NAME = /[\p{L}\p{N}_.-]+/gu;
const CMDLET = /^([a-z]+)-([a-z]\w*)$/i;
/** As people write a PowerShell command, so `npm run clear-cache` is none. */
const CMDLET_AS_WRITTEN = /^[A-Za-z]+-[A-Z]/;
const ESCAPED_BREAKS = 'nrt';
/** What fetches a line of the shell's history or words of it, and what stops that: a backslash, single quotes. PowerShell's `!$name` and the first line of a script fetch none. */
const HISTORY = /\\[^\n]|'[^'\n]*'|"|^#!|!(?:[\w!?^*%#{[./~]|-\d|:\S|\$(?![\w{?(]))|^\^\S/gm;
const DRIVE = /^[a-z]:$/;
const OPTION = /^-|^\/[a-z?]{1,2}(?::|$)/i;
const FLAG_BUNDLE = /^-[a-z]{1,8}$/i;
/** How many words after a program are read to find its subcommand. Keeps the check linear. */
const SUBCOMMAND_WITHIN = 16;

const NO_SUBCOMMANDS: ReadonlyMap<string, number> = new Map();

/** A risk in a text, and the place of the word that makes it one. */
export interface RiskPlace {
  readonly kind: RiskKind;
  readonly at: number;
}

/** The risks found so far. */
class Found {
  readonly risks: RiskPlace[] = [];
  private rank: number = RISK_KINDS.length;

  add(kind: RiskKind, at: number): void {
    this.rank = Math.min(this.rank, RISK_KINDS.indexOf(kind));
    this.risks.push({ kind, at });
  }

  /** The worst kind. */
  get kind(): RiskKind | null {
    return RISK_KINDS[this.rank] ?? null;
  }
}

/** Words by what the rules look for, each with the place of its last use. */
class LastUses {
  readonly words = new Map<string, number>();
  readonly flags = new Map<string, number>();

  add(text: string, i: number): void {
    const word = text.toLowerCase();
    this.words.set(DRIVE.test(word) ? '<drive>' : word, i);
    if (DISK_PATH.test(text)) this.words.set('<device>', i);
    for (const start of STARTS) if (word.startsWith(start)) this.words.set(start, i);
    if (word.startsWith('+') || word.startsWith(':')) this.words.set(word[0], i);
    if (FLAG_BUNDLE.test(text)) for (const flag of text.slice(1)) this.flags.set(flag, i);
  }
}

/** A command's words as its rules look them up. */
class WordIndex {
  private readonly anywhere = new LastUses();
  /** The same without its quoted arguments. */
  private readonly unquoted: LastUses;
  /** The last two options, the last one first. */
  private options: readonly [number, number] = [-1, -1];

  constructor(private readonly all: readonly Word[]) {
    this.unquoted = all.some((word) => word.inQuotes) ? new LastUses() : this.anywhere;
    all.forEach(({ text, inQuotes }, i) => {
      this.anywhere.add(text, i);
      if (inQuotes) return;
      if (this.unquoted !== this.anywhere) this.unquoted.add(text, i);
      if (OPTION.test(text)) this.options = [i, this.options[0]];
    });
  }

  /** Whether one of `words` comes after `place`, and no other option does. */
  hasAlone(place: number, words: readonly string[] = []): boolean {
    const [last, before] = this.options;
    return last > place && before <= place && words.some((word) => this.unquoted.words.get(word) === last);
  }

  /** The last word after `place` that is one of `words` or holds one of `flags`; null when there is none. */
  lastAfter(place: number, words: readonly string[] = [], flags = '', unquoted = false): Word | null {
    const uses = unquoted ? this.unquoted : this.anywhere;
    let last = place;
    for (const word of words) last = Math.max(last, uses.words.get(word) ?? -1);
    for (const flag of flags) last = Math.max(last, uses.flags.get(flag) ?? -1);
    return last > place ? this.all[last] : null;
  }
}

/**
 * The subcommands a program is given, of those its rules ask for, and where the last word of each stands.
 * The word after an option may be its value, so it is read both ways.
 */
function subcommandsOf(words: readonly Word[], program: number, known: ReadonlySet<string>): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  const last = Math.min(words.length - 1, program + SUBCOMMAND_WITHIN);
  let paths: readonly string[] = [''];
  let afterOption = false;
  const outsideQuotes = !words[program].inQuotes;
  for (let i = program + 1; i <= last && paths.length > 0; i += 1) {
    const { text, at, glued } = words[i];
    // The first piece of a word stands for all of it, such as `--context=` for `--context='prod'`.
    if (text === '' || (outsideQuotes && glued && words[i - 1].text !== '')) continue;
    if (text.startsWith('-')) {
      afterOption = !text.includes('=');
      continue;
    }
    const longer = paths.map((path) => (path === '' ? '' : `${path}+`) + text.toLowerCase()).filter((path) => known.has(path));
    for (const path of longer) if (!found.has(path)) found.set(path, at);
    paths = afterOption ? [...new Set([...paths, ...longer])] : longer;
    afterOption = false;
  }
  return found;
}

/** The place of the first word after a program that is not an option. */
function firstOperand(words: readonly Word[], program: number): number {
  let i = program + 1;
  while (i < words.length && (words[i].text === '' || words[i].text.startsWith('-'))) i += 1;
  return i;
}

/** Reads the commands of one text against the rules. */
class Reader {
  readonly found = new Found();
  /** Words a rule already explained, such as the `rm` of `docker rm`, by their place in the text. */
  readonly explained = new Set<number>();
  /** The place of the first variable PowerShell may only show. */
  private bareVariable: number | null = null;
  private powershell = false;

  /** What the command hands on. */
  command(command: Command): ReadonlySet<HandsOn> {
    const { words, given, pipedFrom } = command;
    if (words.length === 0 && given.length === 0 && pipedFrom === null) return NOTHING;
    const programs = words.map((word) => programName(word.text));
    let index: WordIndex | null = null;
    // A risk in a quoted text counts only if a shell reads that text.
    const handsOn = new Set<HandsOn>(pipedFrom?.handsOn);
    for (const { what } of given) handsOn.add(what);
    words.forEach((word, i) => {
      const taken = word.place === 'start' ? kindOfCmdlet(programs[i]) : null;
      if (taken) this.found.add(KIND_BY_NAME.get(programs[i]) ?? taken, word.at);
      const known = RULES_BY_PROGRAM.get(programs[i]);
      if (!known) return;
      const subcommands = known.subcommands.size > 0 ? subcommandsOf(words, i, known.subcommands) : NO_SUBCOMMANDS;
      for (const rule of known.rules) {
        if (rule.atStart && word.place === 'argument') continue;
        index ??= new WordIndex(words);
        if (!this.matches(rule, words, i, subcommands, index)) continue;
        if (rule.atStart && word.place === 'quoted') handsOn.add(rule.kind);
        else this.found.add(rule.kind, word.at);
      }
    });
    if (command.variable === 'isRun') this.found.add('unreadable', command.start);
    if (command.variable === 'mayBeRun') this.bareVariable ??= command.start;
    if (command.powershell) this.powershell = true;
    this.hiddenCode(command, programs);
    if (programs.some((name) => DOWNLOADERS.has(name) || DOWNLOAD_CALL.test(name)) || this.decodes(words, programs)) handsOn.add('unread');
    return handsOn;
  }

  finish(): void {
    if (this.bareVariable !== null && !this.powershell) this.found.add('unreadable', this.bareVariable);
  }

  private matches(rule: CommandRule, words: readonly Word[], program: number, given: ReadonlyMap<string, number>, index: WordIndex): boolean {
    const subcommand = rule.subcommands?.find((path) => given.has(path));
    if (rule.subcommands && subcommand === undefined) return false;
    const from = rule.asTarget ? firstOperand(words, program) : program;
    const found = index.lastAfter(from, rule.words, rule.flags, rule.unquoted);
    if ((rule.words || rule.flags) && !found) return false;
    // An exception in a quoted argument, such as another program's own options, counts only for a risk in one.
    if (index.lastAfter(program, rule.unless, rule.unlessFlags, !found?.inQuotes) || index.hasAlone(program, rule.unlessAlone)) return false;
    if (subcommand !== undefined) this.explained.add(given.get(subcommand) as number);
    return true;
  }

  /** Finds what runs of the code and texts that reach a command. */
  private hiddenCode(command: Command, programs: readonly string[]): void {
    const { words, given } = command;
    const starts = programs.filter((_, i) => words[i].place === 'start');
    const last = starts[starts.length - 1];
    const readsInput = !command.runsInside && (RUNS_INPUT.has(last) || (words.some((word) => word.text === '-s') && starts.some((name) => RUNS_INPUT.has(name))));
    const alone = RUNS_INPUT_ALONE.has(last) && (words[words.length - 1].place === 'start' || words.some((word) => word.text === '-'));
    const runsText = starts.some((name) => RUNS_TEXT.has(name));
    const runsFile = starts.some((name) => RUNS_FILE.has(name));
    for (const what of command.pipedFrom?.handsOn ?? NOTHING) {
      if (readsInput || (alone && what === 'unread')) this.runs(what, command);
    }
    for (const { what, as } of given) {
      if (as === 'file' ? runsFile : what === 'unread' && (as === 'name' || runsText)) this.runs(what, command);
    }
  }

  private runs(what: HandsOn, { start }: Command): void {
    this.found.add(what === 'unread' ? 'runs_hidden_code' : what, start);
  }

  private decodes(words: readonly Word[], programs: readonly string[]): boolean {
    return DECODERS.some(({ program, words: options, flags }) => {
      const at = programs.indexOf(program);
      return at >= 0 && new WordIndex(words).lastAfter(at, options, flags) !== null;
    });
  }
}

/** The place of each DELETE with no WHERE. Each statement ends at the next `;`, `|` or `&`, so every part of the text is read once. */
function deletesEveryRow(text: string): number[] {
  const places: number[] = [];
  const from = /\bdelete\s+from\b/gi;
  const end = /[;|&]/g;
  for (let match = from.exec(text); match; match = from.exec(text)) {
    end.lastIndex = from.lastIndex;
    const stop = end.exec(text)?.index ?? text.length;
    if (!/\bwhere\b/i.test(text.slice(from.lastIndex, stop))) places.push(match.index);
    from.lastIndex = stop;
  }
  return places;
}

/** How far before an UPDATE its opening quote is looked for. */
const QUOTE_WITHIN = 200;

/** The place of each UPDATE with no WHERE, once it is whole: at its `;` or GO, or in quotes. */
function updatesEveryRow(text: string): number[] {
  const places: number[] = [];
  const set = /\bupdate\s+[\w.`"[\]]+(?:\s+(?:as\s+)?\w+)?\s+set\s+[\w.`"[\]]+\s*=/gi;
  const end = /;|\n[ \t]*go[ \t\r]*(?=\n|$)/gi;
  for (let match = set.exec(text); match; match = set.exec(text)) {
    end.lastIndex = set.lastIndex;
    const stop = end.exec(text)?.index;
    const before = text.slice(Math.max(match.index - QUOTE_WITHIN, 0), match.index);
    const quote = before[Math.max(before.lastIndexOf('"'), before.lastIndexOf("'"))];
    const isWhole = stop !== undefined || (quote !== undefined && text.includes(quote, set.lastIndex));
    if (isWhole && !/\bwhere\b/i.test(text.slice(set.lastIndex, stop))) places.push(match.index);
    if (stop === undefined) break;
    set.lastIndex = stop;
  }
  return places;
}

/** Each place where a shell that reads the text as keys fetches from its history: anywhere on a line, in double quotes too. */
function fetchesFromHistory(text: string): number[] {
  const places: number[] = [];
  let inDoubleQuotes = false;
  for (let match = HISTORY.exec(text); match; match = HISTORY.exec(text)) {
    const [mark] = match;
    if (mark === '"') inDoubleQuotes = !inDoubleQuotes;
    else if (mark.startsWith("'")) {
      // There, a single quote is a plain character.
      if (inDoubleQuotes) HISTORY.lastIndex = match.index + 1;
    } else if (mark !== '#!' && !mark.startsWith('\\')) places.push(match.index);
  }
  return places;
}

/** The kind of a PowerShell command that takes something away; null for any other name. */
function kindOfCmdlet(name: string): RiskKind | null {
  const [, verb, noun] = CMDLET.exec(name) ?? [];
  return verb && !IN_SESSION.has(noun.toLowerCase()) ? (KIND_BY_VERB.get(verb.toLowerCase()) ?? null) : null;
}

/** Names are matched without case, as PowerShell and a Mac's disk do. */
function kindOfName(word: string): RiskKind | null {
  const known = KIND_BY_NAME.get(word.toLowerCase().replace(/\.exe$|(?<=^mkfs)\..*$/, ''));
  return known ?? (CMDLET_AS_WRITTEN.test(word) ? kindOfCmdlet(word) : null);
}

/** The kind of risk in a command's text, the one that does the most harm; null when there is none. `typed`: a shell reads it as keys, and puts a line from its history in place of `!ls`. */
export function commandRisk(text: string, typed = false): RiskKind | null {
  return risksIn(text, typed).kind;
}

/** Every risk in a command's text, by its place. */
export function commandRisks(text: string, typed = false): readonly RiskPlace[] {
  return risksIn(text, typed).risks;
}

function risksIn(command: string, typed: boolean): Found {
  const text = withPlainBlanks(command);
  const reader = new Reader();
  readCommands(text, (one) => reader.command(one));
  reader.finish();
  const { found, explained } = reader;
  for (const { 0: word, index } of text.matchAll(NAME)) {
    if (explained.has(index)) continue;
    // A line break written out, as in $'cd /srv\nrm x', puts its letter in front of the name.
    const afterBreak = text[index - 1] === '\\' && ESCAPED_BREAKS.includes(word[0]) ? kindOfName(word.slice(1)) : null;
    const kind = kindOfName(word) ?? afterBreak;
    if (kind !== null) found.add(kind, index);
  }
  for (const { kind, pattern } of TEXT_RULES) for (const { index } of text.matchAll(pattern)) found.add(kind, index);
  for (const at of [...deletesEveryRow(text), ...updatesEveryRow(text)]) found.add('deletes_data', at);
  if (typed) for (const at of fetchesFromHistory(text)) found.add('unreadable', at);
  return found;
}
