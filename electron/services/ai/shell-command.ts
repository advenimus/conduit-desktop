/** One command of a text: which of its words is its name, what it runs and what it is only given. */

import type { RiskKind } from './command-risk-rules.js';
import { CALLS, EXEC_IN_CONTAINER, IN_CONTAINER, names, POWERSHELL, RUN_IN_PROJECT, RUNS_IN_PROJECT, SHELLS, TO_MACHINE, wrapper, WRAPPERS, type Wrapper } from './command-wrappers.js';

export interface Word {
  readonly text: string;
  /** Where the word stands in the whole text. */
  readonly at: number;
  /** `quoted`: a command would start here if the quoted text around it were run. */
  readonly place: 'start' | 'quoted' | 'argument';
  /** It stands inside a quoted argument. */
  readonly inQuotes: boolean;
  /** It belongs to the word before it, as each part of `a"b c"d` does. */
  readonly glued: boolean;
}

/** What cmd's `if` compares two values with; the command stands after the second one. */
const COMPARES = /==|^(?:equ|neq|lss|leq|gtr|geq)$/i;
const COMPARED_QUOTE = /[^"\n]{0,200}"[ \t]*(?:==|(?:equ|neq|lss|leq|gtr|geq)[ \t])/iy;
const COMPARISON = wrapper();

/** Words that stand before a command without being one. */
const KEYWORDS: ReadonlySet<string> = new Set(names('! coproc if then elif else do while until'));

const RUNS_NEXT_WORD = /^(?:-[a-z]*c|--(?:(?:ssh-)?command|scripts)=?|[-/]com[man]*d?|\/[ck])$/i;
/** The same with the command right after its `=`. */
export const GIVES_COMMAND = /^--(?:(?:ssh-)?command|scripts)=/;
const RUNS_NEXT_IN_FIND: ReadonlySet<string> = new Set(names('-exec -execdir -ok -okdir'));
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const VARIABLE = /^(?:\$[\w@*]+|\$\{[^}]*\})+$/;
const CMD_VARIABLE = /^(?:%\w+%|!\w+!)+$/;
/** Prints the text after it, for a shell to run when one reads it. */
const PRINTS: ReadonlySet<string> = new Set(names('echo printf write-output'));
/** Takes the text it is given as data, code of its own or a file to write: no shell runs its lines. */
const READS_TEXT =
  /^(?:cat|tee|read|python[\d.]*|node|deno|bun|ruby|perl|php|lua|rscript|psql|mysql|mariadb|sqlite3|jq|yq|sed|awk|grep|head|tail|sort|wc|git|gh|curl|patch|base64|kubectl)$/;
/** An option of python and the like that takes no code, file or module. */
const PLAIN_OPTION = /^-[A-Zabdfghijklopqrstuvwxyz0-9]*$/;
/** Sets variables to the text after it. */
const SETS: ReadonlySet<string> = new Set(names('export local declare readonly'));
/** What git and gh give to a shell. */
const GIVES_SHELL = /^(?:alias|bisect|codespace|config|cs|difftool|filter-branch|foreach|mergetool|rebase)$/;
/** Wrappers that hand on each argument as it is. Others, such as ssh, join them to a line that a shell reads again. */
const HANDS_ON_AS_IS: ReadonlySet<string> = new Set(names('sudo doas env command exec nohup setsid time nice ionice timeout stdbuf xargs'));
/** What stands before the command in a line of a crontab. */
const CRON_TIME = /^(?:[\d*][\d*,/-]*|@[a-z]+)$/i;
/** psexec's computer, not a program in a shared folder. */
const COMPUTER = /^\\\\[^\\]+$/;
/** After a variable, a word that shows PowerShell or arithmetic is reading it, not running it. */
const READS_VARIABLE = /^(?:[-+*/%]?=.*|[-+*/%]|\+\+|--|in|-[ci]?(?:eq|ne|gt|lt|ge|le|like|notlike|match|notmatch|contains|notcontains|in|notin|is|isnot|as|split|join|replace|and|or|xor))$/i;
/** PowerShell's `$x =`, on its own or glued to the command after it. */
const ASSIGNS = /^\+?=$/;
const ASSIGNED_WORD = /^(\$[\w:]+)(\+?=)(?=[a-z])/i;
const CMDLET = /^(?:get|set|new|select|where|foreach|format|sort|out|convertto|convertfrom|measure|group|export|import|write|read|start|stop|restart|test|invoke|add|remove|clear|enable|disable|copy|move|join|split)-[a-z]+$/;
/** Variables and short names only PowerShell has. */
const POWERSHELL_OWN = /^(?:\$(?:ps[a-z]+|true|false|null|_|error|host|lastexitcode|profile|matches)|ft|fl|fw|gm|%|\?)$/i;
const TESTS: ReadonlySet<string> = new Set(names('[ [[ test'));
const CONDITION = /^(?:if|elseif|while|until|switch|foreach)$/i;
const withoutFolder = (text: string): string => text.slice(Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1);

/** A program's name without its folder, `.exe` or cmd's leading `@`, in lower case, as PowerShell and a Mac's disk match it. */
export function programName(text: string): string {
  const name = withoutFolder(text.startsWith('@') ? text.slice(1) : text).toLowerCase();
  return name.endsWith('.exe') ? name.slice(0, -4) : name;
}

/** Whether an option of a wrapper takes the next word as its value. */
function takesValue(option: string, { valued, windows }: Wrapper): boolean {
  if (valued.has(option)) return true;
  if (windows || option.startsWith('--')) return false;
  const at = [...option].findIndex((letter) => valued.has(`-${letter}`));
  return at > 0 && at === option.length - 1;
}

/** What a command hands on with its output: code nobody has read, or a risk in a text it prints. */
export type HandsOn = 'unread' | RiskKind;
export const NOTHING: ReadonlySet<never> = new Set();

/** How a command takes what others inside it print: as its name, as a text or as a file to read. */
export type Output = 'name' | 'text' | 'file';
interface Given {
  readonly what: HandsOn;
  readonly as: Output;
}
const NOTHING_GIVEN: readonly never[] = [];

/** Where the words of a wrapper stand, until the command it runs. */
interface Wrapping {
  readonly by: Wrapper;
  /** Operands still to come. */
  operands: number;
  /** The next word is an option's value. */
  valueNext: boolean;
  /** A quoted text here is a title. */
  titleNext: boolean;
}

/** One command: its words up to the next `;`, `|`, `&`, bracket or line. */
export class Command {
  readonly words: Word[] = [];
  /** Whether its name is a variable: every shell runs that one (`isRun`), or PowerShell would only show its value (`mayBeRun`). */
  variable: 'none' | 'isRun' | 'mayBeRun' = 'none';
  /** What it runs is a command of its own, such as the text after `sh -c`. */
  runsInside = false;
  /** Something here only PowerShell writes. */
  powershell = false;
  /** What the commands inside it, or in the group it ends, hand on to it. */
  given: readonly Given[] = NOTHING_GIVEN;
  handsOn: ReadonlySet<HandsOn> = NOTHING;
  /** Brackets or a group such as `if ... fi` end here, so it stands for a command even without a word. */
  endsGroup = false;
  /** It stands in a text a program is given, which is run only if a shell reads that text. */
  isText = false;
  /** It stands in a here-text of a command that is no shell, such as xargs, which may add to it. */
  isInput = false;
  /** Quotes, `$(...)` or other brackets stand among its words, so these do not show all it is given. */
  isJoined = false;
  /** The command whose quoted argument it stands in. */
  quotedFor: Command | null = null;
  /** Its name stands alone, or with options that name no code: it reads its code from its input. */
  isBare = false;
  /** It starts a shell of its own that no wrapper stands for, as `docker run alpine sh` does. */
  startsShell = false;
  /** It runs what it reads. */
  readsCode = false;
  /** Its output goes to such a command, as in `tee >(sh)`. */
  feedsShell = false;
  /** Where the last command in brackets here starts. */
  startInside = 0;

  private program = '';
  /** A shell reads its arguments again. */
  private readAgain = false;
  /** Every word so far sets a variable. */
  private onlySets = true;
  /** The text it prints, read as a command: it runs if a shell reads it. */
  private printed: Command | null = null;
  /** Its name, or that of a command it runs, is still to come. */
  private nameNext = true;
  /** Set while that name comes after a wrapper's own words. */
  private wrapping: Wrapping | null = null;
  /** After an `if` that may be cmd's, until its command. */
  private inIf = false;
  /** After PowerShell's `$x =`: a word here is a command, and a quoted text only a value. */
  private afterAssign = false;

  /** `pipedFrom`: the command whose output it reads. `called`: it stands after a single `&`, which runs a variable in PowerShell. */
  constructor(
    readonly pipedFrom: Command | null = null,
    public called = false,
    /** It stands in a condition or a sum, which reads a variable and never runs it. */
    private onlyReads = false,
    /** It is what another command prints. */
    private readonly isPrinted = false,
  ) {}

  /** The place of its first word, or of the first one in its brackets. */
  get start(): number {
    return this.words[0]?.at ?? this.startInside;
  }

  /** Whether brackets opened now hold a condition. */
  get testsNext(): boolean {
    return this.words.length > 0 && CONDITION.test(this.words[this.words.length - 1].text);
  }

  /** Whether it reads its input as a text, and no shell runs a line of it. */
  get readsText(): boolean {
    return READS_TEXT.test(this.program) && !this.feedsShell && !this.startsShell;
  }

  /** Whether it is a shell that runs each line it reads. */
  get isShell(): boolean {
    return !this.runsInside && (SHELLS.has(this.program) || this.program === 'ssh');
  }

  /** Whether a quoted text here is only a value: no shell runs a line of it. `glued`: it goes on the word before. */
  takesQuoteAsText(glued: boolean): boolean {
    if (this.program === '') return this.wrapping === null && this.words.length > 0 && this.onlySets;
    if (this.readAgain || (glued && this.words[this.words.length - 1].place === 'start')) return false;
    return READS_TEXT.test(this.program) || PRINTS.has(this.program) || SETS.has(this.program);
  }

  /** Whether the next word names what runs, so a quoted text here is run whole. */
  get expectsName(): boolean {
    return this.nameNext && !this.afterAssign && (this.wrapping === null || (!this.wrapping.valueNext && this.wrapping.operands === 0));
  }

  take(what: HandsOn, as: Output): void {
    if (!this.given.some((one) => one.what === what && one.as === as)) this.given = [...this.given, { what, as }];
  }

  /** What runs was given inside quotes or brackets, which are read as commands of their own. */
  givenInside(): void {
    this.runsInside = true;
    if (this.wrapping?.titleNext) this.wrapping.titleNext = false;
    else this.hasName();
  }

  /** Whether the quoted text from `after` on is a value cmd's `if` compares, not a command. */
  comparesQuote(text: string, after: number): boolean {
    COMPARED_QUOTE.lastIndex = after;
    return this.inIf && COMPARED_QUOTE.test(text);
  }

  /** `following`: the character after it. */
  add(text: string, at: number, following = ''): void {
    const assigned = this.words.length === 0 ? ASSIGNED_WORD.exec(text) : null;
    if (assigned) {
      this.add(assigned[1], at);
      this.add(assigned[2], at + assigned[1].length);
      return this.add(text.slice(assigned[0].length), at + assigned[0].length, following);
    }
    if (this.takeComparison(text, following)) return this.addPart(text, at, 'argument', false);
    const given = this.wrapping ? GIVES_COMMAND.exec(text)?.[0] : undefined;
    if (given && given !== text) {
      this.add(given, at);
      return this.add(text.slice(given.length), at + given.length, following);
    }
    // `$x = unlink($file)` calls a function of a program's code.
    const start = this.takeWord(text) && !(this.afterAssign && following === '(' && /^\w+$/.test(text) && !CALLS.has(text.toLowerCase()));
    this.words.push({ text, at, place: start ? 'start' : PRINTS.has(this.program) ? this.placePrinted(text, at) : 'argument', inQuotes: false, glued: false });
    if (!ASSIGNMENT.test(text)) this.onlySets = false;
    if (!start && !PLAIN_OPTION.test(text)) this.isBare = false;
    if (start) this.startsWith(text);
    else if (!this.nameNext) this.takesArgument(text);
  }

  /** A word glued to the one before it, or after a `>`. */
  addGlued(text: string, at: number, following: string, glued: boolean): void {
    this.takeComparison(text, following);
    this.addPart(text, at, 'argument', glued);
  }

  /** A word that cannot be the command's name. */
  private addPart(text: string, at: number, place: 'quoted' | 'argument', glued: boolean, inQuotes = false): void {
    this.words.push({ text, at, place, inQuotes, glued });
  }

  /** A word inside a quoted argument. `starts`: a command would start here if that text were run. */
  addQuoted(text: string, at: number, starts: boolean): void {
    if (starts) this.printed = new Command(null, false, false, true);
    this.addPart(text, at, this.placePrinted(text, at), true, true);
  }

  private placePrinted(text: string, at: number): 'quoted' | 'argument' {
    if (this.isPrinted) return 'argument';
    this.printed ??= new Command(null, false, false, true);
    if (this.printed.words.length === 0 && (text === '' || text.startsWith('-') || CRON_TIME.test(text))) return 'argument';
    this.printed.add(text, at);
    return this.printed.words[this.printed.words.length - 1].place === 'start' ? 'quoted' : 'argument';
  }

  /** Moves past a comparison of cmd's `if`, so the word after its second value is a command; false when `text` is none. */
  private takeComparison(text: string, following: string): boolean {
    if (!this.inIf || !COMPARES.test(text)) return false;
    this.inIf = false;
    this.variable = 'none';
    this.wraps(COMPARISON).valueNext = !(/==./.test(text) || (text.endsWith('==') && (following === '"' || following === "'")));
    return true;
  }

  /** Moves past one of the words that may stand before a name; true when `text` is the name. */
  private takeWord(text: string): boolean {
    if (!this.nameNext) return false;
    const word = text.toLowerCase();
    // Options come first in a text such as '-NoProfile -Command del x', which is given to a shell.
    if (this.words.length === 0 && !this.wrapping && (RUNS_NEXT_WORD.test(text) || /^-[a-z]{2}/i.test(text))) this.wraps(POWERSHELL);
    if (this.wrapping) {
      const { by } = this.wrapping;
      if (this.wrapping.valueNext) {
        this.wrapping.valueNext = false;
        return false;
      }
      const option = by.windows ? word : text;
      if (RUNS_NEXT_WORD.test(text) && !by.valued.has(option)) {
        this.wrapping = null;
        return false;
      }
      if (text.startsWith('-') || (by.windows && (text.startsWith('/') || COMPUTER.test(text)))) {
        this.wrapping.valueNext = takesValue(option, by);
        return false;
      }
      if (this.wrapping.operands > 0) {
        this.wrapping.operands -= 1;
        return false;
      }
    }
    if (word === 'if') this.inIf = true;
    else if (TESTS.has(word)) this.inIf = false;
    const beforeTest = this.inIf && (word === 'not' || word === '/i');
    return !ASSIGNMENT.test(text) && !KEYWORDS.has(word) && !beforeTest;
  }

  private startsWith(text: string): void {
    const name = programName(text);
    this.program = name;
    this.isBare = true;
    this.afterAssign = false;
    const wraps = WRAPPERS.get(name);
    if (wraps) {
      this.wraps(wraps);
      if (!HANDS_ON_AS_IS.has(name)) this.readAgain = true;
    } else this.hasName();
    if (CALLS.has(name)) this.called = true;
    if (CMD_VARIABLE.test(text) && !wraps) this.variable = 'isRun';
    const own = withoutFolder(text);
    if (CMDLET.test(name) || POWERSHELL_OWN.test(own)) this.powershell = true;
    else if (own.startsWith('$') && !this.onlyReads) {
      if (this.called) this.variable = 'isRun';
      else if (VARIABLE.test(own)) this.variable = 'mayBeRun';
      else this.powershell = true;
    }
  }

  private takesArgument(text: string): void {
    if ((this.program === 'git' || this.program === 'gh') && GIVES_SHELL.test(text)) {
      this.readAgain = true;
      this.startsShell = text !== 'config';
    }
    const before: Word | undefined = this.words[this.words.length - 2];
    const afterName = before?.place === 'start';
    if (afterName && before.text.startsWith('$') && ASSIGNS.test(text)) {
      this.nameNext = true;
      this.afterAssign = true;
      this.onlyReads = true;
    }
    if (this.variable === 'mayBeRun' && afterName && READS_VARIABLE.test(text)) {
      this.variable = 'none';
      this.powershell = true;
      return;
    }
    const shell = SHELLS.get(programName(text));
    const toMachine = TO_MACHINE.get(this.program)?.get(`${before?.text} ${text}`);
    if (shell) {
      this.wraps(shell);
      this.readAgain = true;
      if (IN_CONTAINER.has(this.program)) this.startsShell = true;
    } else if (text === 'exec' && IN_CONTAINER.has(this.program)) this.wraps(EXEC_IN_CONTAINER);
    else if (text === 'run' && RUNS_IN_PROJECT.has(this.program)) this.wraps(RUN_IN_PROJECT);
    else if (toMachine) {
      this.wraps(toMachine);
      this.readAgain = true;
      this.startsShell = true;
    }
    else if (RUNS_NEXT_IN_FIND.has(text) || (this.program === 'for' && text.toLowerCase() === 'do')) this.nameNext = true;
  }

  private hasName(): void {
    this.nameNext = false;
    this.wrapping = null;
  }

  private wraps(by: Wrapper): Wrapping {
    this.nameNext = true;
    this.wrapping = { by, operands: by.operands, valueNext: false, titleNext: by.titled === true };
    return this.wrapping;
  }
}
