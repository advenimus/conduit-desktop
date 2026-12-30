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
import { readCommands, withPlainBlanks } from './command-words.js';
import { NOTHING, programName, type Command, type HandsOn, type Word } from './shell-command.js';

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
/** How far before a word its `>` is looked for. */
const REDIRECT_WITHIN = 8;
/** How many words after a program are read to find its subcommand. Keeps the check linear. */
const SUBCOMMAND_WITHIN = 16;

/** With no command of their own these start a shell, which reads its input. */
const STARTS_SHELL: ReadonlySet<string> = new Set(['su', 'runuser']);
const AS_USER: ReadonlySet<string> = new Set(['sudo', 'doas']);
const LOGS_IN = /^(?:-[A-Za-z]*[is]u?|--login|--shell)$/;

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

const IN_CONTAINER = String.raw`(?:docker|podman|kubectl|pct|lxc|incus) (?:--context [\w.-]+ )?exec (?:-[it]{1,2} )?(?:[\w.-]+|\$\w+) (?:-- )?(?:sudo )?`;
const FIRST = String.raw`(?:(?:do|then|else) )?(?:timeout \w+ )?(?:sudo (?:-u [\w-]+ )?)?`;
/** ssh with its options and the machine, and no word of a command yet. */
const TO_HOST = String.raw`ssh (?:-[46AaCfGgKkMNnqTtVvXxYy]+ |-[BbcDEeFIiJLlmOopRSWw] ?[\w.:=@%/~-]+ )*[\w.:@%][\w.:@%-]* `;
/** What may stand before an `rm` that deletes only what it names, unlike after xargs or find. */
const BEFORE_RM = new RegExp(`^${FIRST}(?:${IN_CONTAINER}|${TO_HOST}(?:sudo )?)?$`);
const WORDS_BEFORE_RM = 16;
/** What may be given such an `rm` in quotes: it adds nothing to it, unlike `xargs ssh web-01`. */
const GIVEN_RM = new RegExp(String.raw`^${FIRST}(?:${TO_HOST}|(?:${IN_CONTAINER})?(?:/bin/)?(?:bash|sh|zsh|dash|ash|ksh) -[a-z]*c )$`);
const WORDS_AROUND_RM = 16;
const RM_OPTION = /^(?:-[fv]{1,2}|--)$/;
const TEMP_FILE = /^\/tmp\/(?!\.{1,2}$)[\w.-]+$/;
const AFTER_WORD = /[\s;|&>)"'`]/;
/** What truly ends a command. After a quote mark nothing may follow: `eval 'rm x' y` and `'rm x'y` hand it more. */
const COMMAND_END = /[ \t]*(?:["'`](?:[ \t]*(?:2>&1|[12&]?>>?[ \t]*\/dev\/null))*[ \t]*)?(?:[\r\n;|&)]|$)/y;

const spaced = (words: readonly Word[]): string => words.map(({ text }) => `${text} `).join('');

/** Longer than the words of any honest command that is let through; keeps the check linear. */
const CHARS_AROUND_RM = 500;

/** Whether the words are what `pattern` allows. */
function allows(pattern: RegExp, words: readonly Word[], most: number): boolean {
  if (words.length > most) return false;
  if (words.reduce((sum, { text }) => sum + text.length, 0) > CHARS_AROUND_RM) return false;
  return pattern.test(spaced(words));
}

/** Whether an `rm` deletes plainly named files right in `/tmp` and nothing else: no folder, wildcard or variable. */
function deletesTempFiles({ words, isJoined, isText, isInput }: Command, rm: number, text: string): boolean {
  if (isJoined || isText || isInput || rm > WORDS_BEFORE_RM || !allows(BEFORE_RM, words.slice(0, rm), WORDS_BEFORE_RM)) return false;
  const last = words[words.length - 1];
  COMMAND_END.lastIndex = last.at + last.text.length;
  if (!COMMAND_END.test(text)) return false;
  let files = 0;
  for (const word of words.slice(rm + 1)) {
    const next = text[word.at + word.text.length];
    if (word.glued || (next !== undefined && !AFTER_WORD.test(next))) return false;
    const before = text.slice(Math.max(word.at - REDIRECT_WITHIN, 0), word.at);
    if (/>[ \t]*$/.test(before)) {
      if (word.text !== '/dev/null') return false;
    } else if (/^[12]$/.test(word.text)) {
      if (next !== '>' && !before.endsWith('>&')) return false;
    } else if (TEMP_FILE.test(word.text)) files += 1;
    else if (!RM_OPTION.test(word.text)) return false;
  }
  return files > 0;
}

/** Reads the commands of one text against the rules. */
class Reader {
  readonly found = new Found();
  /** Words a rule already explained, such as the `rm` of `docker rm`, by their place in the text. */
  readonly explained = new Set<number>();
  /** The place of the first variable PowerShell may only show. */
  private bareVariable: number | null = null;
  private powershell = false;

  constructor(
    private readonly text: string,
    /** A shell reads it as keys, and Tab puts in the name of a file. */
    private readonly completes: boolean,
  ) {}

  /** Whether the commands around a quoted text add nothing to what it runs, by the innermost of them. */
  private readonly around = new Map<Command, boolean>();

  private runsAlone({ quotedFor }: Command): boolean {
    const unknown: Command[] = [];
    let one = quotedFor;
    while (one !== null && !this.around.has(one)) {
      unknown.push(one);
      one = one.quotedFor;
    }
    let alone = one === null || this.around.get(one) === true;
    for (const command of unknown.reverse()) {
      alone = alone && allows(GIVEN_RM, command.words, WORDS_AROUND_RM);
      this.around.set(command, alone);
    }
    return alone;
  }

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
      if (programs[i] === 'rm' && word.place === 'start' && !this.completes && deletesTempFiles(command, i, this.text) && this.runsAlone(command)) this.explained.add(word.at + word.text.length - 'rm'.length);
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
    if (command.isText) {
      if (command.variable !== 'none') handsOn.add('unreadable');
    } else {
      if (command.variable === 'isRun') this.found.add('unreadable', command.start);
      if (command.variable === 'mayBeRun') this.bareVariable ??= command.start;
      if (command.powershell) this.powershell = true;
    }
    this.hiddenCode(command, programs);
    if (programs.some((name) => DOWNLOADERS.has(name) || DOWNLOAD_CALL.test(name)) || this.decodes(words, programs)) handsOn.add('unread');
    if (command.feedsShell) for (const what of handsOn) this.runs(what, command);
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
    // After `-s` a shell reads its input, and a quoted text is an argument of that script.
    const takesInput = RUNS_INPUT.has(last) || STARTS_SHELL.has(last) || (AS_USER.has(last) && words.some(({ text }) => LOGS_IN.test(text))) || command.startsShell;
    const readsInput = (!command.runsInside && takesInput) || (words.some((word) => word.text === '-s') && starts.some((name) => RUNS_INPUT.has(name)));
    const alone = RUNS_INPUT_ALONE.has(last) && (command.isBare || words.some((word) => word.text === '-'));
    command.readsCode = readsInput || alone;
    const runsText = starts.some((name) => RUNS_TEXT.has(name));
    const runsFile = starts.some((name) => RUNS_FILE.has(name));
    for (const what of command.pipedFrom?.handsOn ?? NOTHING) {
      if (readsInput || (alone && what === 'unread')) this.runs(what, command);
    }
    for (const { what, as } of given) {
      if (as === 'file' ? runsFile : (what === 'unread' || what === 'unreadable') && (as === 'name' || runsText)) this.runs(what, command);
    }
  }

  private runs(what: HandsOn, { start, isText }: Command): void {
    if (isText && what === 'unreadable') return;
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

/** The kind of risk in a command's text, the one that does the most harm; null when there is none. `typed`: a shell reads it as keys, and puts a line from its history in place of `!ls`. `edited`: keys among them may have put more into the line. */
export function commandRisk(text: string, typed = false, edited = false): RiskKind | null {
  return risksIn(text, typed, edited).kind;
}

/** Every risk in a command's text, by its place. */
export function commandRisks(text: string, typed = false, edited = false): readonly RiskPlace[] {
  return risksIn(text, typed, edited).risks;
}

function risksIn(command: string, typed: boolean, edited: boolean): Found {
  const text = withPlainBlanks(command);
  const reader = new Reader(text, typed && (edited || text.includes('\t')));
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
