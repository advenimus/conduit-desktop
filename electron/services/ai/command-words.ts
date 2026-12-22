/**
 * Splits a text into the commands it holds, for the shells an agent may write for: Unix shells,
 * PowerShell, cmd and network gear. It knows just enough to tell a command's name from its
 * arguments: a quoted text is an argument, unless it stands where a command's name does or a shell
 * is told to run it. One pass, so the time grows with the length of the text only.
 */
import type { RiskKind } from './command-risk-rules.js';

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

/** What a wrapper such as sudo takes before the command it runs. */
interface Wrapper {
  /** Options that take the next word as their value. Any other option is taken to stand alone. */
  readonly valued: ReadonlySet<string>;
  /** Words before the command that are not options, such as ssh's host. */
  readonly operands: number;
  /** Its options may start with `/`, and are read in lower case. */
  readonly windows: boolean;
  /** A quoted text may come first that is a title, not the command. */
  readonly titled?: true;
}

const names = (list: string): string[] => list.split(' ').filter(Boolean);
const wrapper = (valued = '', operands = 0): Wrapper => ({ valued: new Set(names(valued)), operands, windows: false });
const windowsWrapper = (valued = '', operands = 0): Wrapper => ({ ...wrapper(valued, operands), windows: true });

const SHELL = wrapper('-o -O --rcfile --init-file');
const POWERSHELL = windowsWrapper(
  '-executionpolicy -ex -exec -execu -ep -windowstyle -w -version -inputformat -outputformat -workingdirectory -wd -configurationname',
);

export const UNIX_SHELLS: readonly string[] = names('sh bash zsh ksh dash ash');

/** Every shell the check knows, as it starts another command. */
const SHELLS: ReadonlyMap<string, Wrapper> = new Map([
  ...[...UNIX_SHELLS, 'fish'].map((name) => [name, SHELL] as const),
  ...names('cmd %comspec%').map((name) => [name, windowsWrapper()] as const),
  ['powershell', POWERSHELL],
  ['pwsh', POWERSHELL],
]);

export const SHELL_NAMES: readonly string[] = [...SHELLS.keys()];

/** Words that run what is held in the variable after them, in every shell. */
const CALLS: ReadonlySet<string> = new Set(names('. source eval iex invoke-expression'));

const SSH_VALUES = '-i -l -o -p -F -J -L -R -D -b -c -E -m -B -I -O -P -Q -S -W -w -e';

const WRAPPERS: ReadonlyMap<string, Wrapper> = new Map([
  ...SHELLS,
  ...[...CALLS, ...names('nohup busybox trap')].map((name) => [name, wrapper()] as const),
  ['setsid', wrapper()],
  ['call', windowsWrapper()],
  ['start', { ...windowsWrapper('/d /node /affinity'), titled: true }],
  ['start-process', windowsWrapper()],
  ['sudo', wrapper('-u -g -p -h -C -D -R -T -U -r -t --user --group --chdir --prompt --host')],
  ['doas', wrapper('-u -C')],
  ['su', wrapper('-s -g -G -w', 1)],
  ['runuser', wrapper('-s -g -G -w', 1)],
  ['env', wrapper('-u -C --unset --chdir')],
  // `command -v x` only looks x up, so x is read as a value.
  ['command', wrapper('-v -V')],
  ['exec', wrapper('-a')],
  ['time', wrapper('-f -o --format --output')],
  ['nice', wrapper('-n --adjustment')],
  ['ionice', wrapper('-c -n --class --classdata')],
  ['timeout', wrapper('-k -s --kill-after --signal', 1)],
  ['watch', wrapper('-n --interval')],
  ['xargs', wrapper('-I -n -P -L -d -s -a -E -J -R -S')],
  ['chroot', wrapper('', 1)],
  ['nsenter', wrapper('-t -S -G --target')],
  ['stdbuf', wrapper('-i -o -e')],
  ['sshpass', wrapper('-f -d -p -P')],
  ['plink', wrapper('-i -l -P -pw -load -D -L -R -m', 1)],
  ['winrs', windowsWrapper()],
  ['runas', windowsWrapper()],
  ['ssh', wrapper(SSH_VALUES, 1)],
  [
    'systemd-run',
    wrapper('-u -p -H -M -E --on-active --on-boot --on-calendar --unit --property --uid --gid --setenv --slice --description --host --machine'),
  ],
  ['pkexec', wrapper('--user')],
  ['flock', wrapper('-w -E --timeout --wait --conflict-exit-code', 1)],
  ['parallel', wrapper('-a -I -j -L -N -n -S --jobs')],
  ['strace', wrapper('-a -b -e -E -I -o -O -p -P -s -S -u -U -X')],
  ['unshare', wrapper('-G -R -S -w')],
  ['wsl', wrapper('-d -u --distribution --user --cd')],
  ...names('psexec psexec64').map((name) => [name, windowsWrapper('-u -p -n -r -w -a')] as const),
  ['forfiles', windowsWrapper('/p /m /d')],
  ...names('exist defined errorlevel').map((name) => [name, wrapper('', 1)] as const),
]);

/** What takes a container and then a command after its `exec`. */
const IN_CONTAINER: ReadonlySet<string> = new Set(names('docker docker-compose podman kubectl oc lxc incus pct'));
const EXEC_IN_CONTAINER = wrapper('-c -e -f -n -u -w --container --env --env-file --index --namespace --user --workdir', 1);

const GCLOUD_SSH = wrapper(
  `${SSH_VALUES} --zone --project --region --network --dest-group --container --worker --output-directory --ssh-flag --ssh-key-file --ssh-key-expiration --ssh-key-expire-after --strict-host-key-checking --account --configuration --format --verbosity --impersonate-service-account --billing-project`,
  1,
);
const FLY_VALUES = '-a -c -o -r -g -u -A -t --app --config --org --region --process-group --user --address --machine --container --timeout --access-token';
const FLY = new Map([
  ['ssh console', wrapper(FLY_VALUES)],
  ...names('machine machines m').map((name) => [`${name} exec`, wrapper(FLY_VALUES, 1)] as const),
]);
/** A cloud's own tools that send a command to a machine, by the last two words before the machine's own. */
const TO_MACHINE: ReadonlyMap<string, ReadonlyMap<string, Wrapper>> = new Map([
  ['gcloud', new Map([['compute ssh', GCLOUD_SSH], ['tpu-vm ssh', GCLOUD_SSH]])],
  ['fly', FLY],
  ['flyctl', FLY],
  ['az', new Map([['run-command invoke', wrapper('-g -n -o --resource-group --name --command-id --instance-id --ids --subscription --output --query --parameters')]])],
  ['doctl', new Map([['compute ssh', wrapper('-c -o -t -u --config --output --access-token --api-url --context --ssh-user --ssh-port --ssh-key-path --ssh-retry-max', 1)]])],
  ['hcloud', new Map([['server ssh', wrapper(`${SSH_VALUES} -u --user --port`, 1)]])],
]);

/** What cmd's `if` compares two values with; the command stands after the second one. */
const COMPARES = /==|^(?:equ|neq|lss|leq|gtr|geq)$/i;
const COMPARED_QUOTE = /[^"\n]{0,200}"[ \t]*(?:==|(?:equ|neq|lss|leq|gtr|geq)[ \t])/iy;
const COMPARISON = wrapper();

/** Words that stand before a command without being one. */
const KEYWORDS: ReadonlySet<string> = new Set(names('! coproc if then elif else do while until'));

const RUNS_NEXT_WORD = /^(?:-[a-z]*c|--(?:(?:ssh-)?command|scripts)=?|[-/]com[man]*d?|\/[ck])$/i;
/** The same with the command right after its `=`. */
const GIVES_COMMAND = /^--(?:(?:ssh-)?command|scripts)=/;
const RUNS_NEXT_IN_FIND: ReadonlySet<string> = new Set(names('-exec -execdir -ok -okdir'));
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const VARIABLE = /^(?:\$[\w@*]+|\$\{[^}]*\})+$/;
const CMD_VARIABLE = /^(?:%\w+%|!\w+!)+$/;
/** Prints the text after it, for a shell to run when one reads it. */
const PRINTS: ReadonlySet<string> = new Set(names('echo printf write-output'));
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
/** PowerShell's own way to go through a list. */
const FOREACH_IN = /\(\s*\$\w+\s+in\b/iy;
/** What a Windows path starts with, up to its first backslash: a drive, a dot or a computer. */
const WINDOWS_FOLDER = /(?:[a-z]:|\.{1,2}|\\\\[\w.$-]+)\\/iy;
/** The same with a variable, which can also stand in front of a written-out line break: "$x\n". */
const VARIABLE_FOLDER = /(?:%[\w~]+%?|\$(?:env:)?\w+|\$\{[\w:]+\})\\/iy;
/** Brackets that are part of a word: `${name}`, `{}` and a list such as `{a,b}`. The length limit keeps the search linear. */
const BRACES_IN_WORD = /\$\{[^{}\n]{0,200}\}|\{\}|\{(?=[^\s{}]{0,200}\})[^\s{},]{0,200}(?:,|\.\.)[^\s{}]{0,200}\}/y;

/** Blanks that split words in PowerShell only. */
const OTHER_BLANKS = /[^\S \t\r\n]|\u0085/g;

/** The text with a space for every blank that is no space, tab or line break. */
export const withPlainBlanks = (text: string): string => text.replace(OTHER_BLANKS, ' ');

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
type Output = 'name' | 'text' | 'file';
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
  /** Where the last command in brackets here starts. */
  startInside = 0;

  private program = '';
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
    this.afterAssign = false;
    const wraps = WRAPPERS.get(name);
    if (wraps) this.wraps(wraps);
    else this.hasName();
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
    if (shell) this.wraps(shell);
    else if (text === 'exec' && IN_CONTAINER.has(this.program)) this.wraps(EXEC_IN_CONTAINER);
    else if (toMachine) this.wraps(toMachine);
    else if (RUNS_NEXT_IN_FIND.has(text) || (text.toLowerCase() === 'do' && this.words[0].text.toLowerCase() === 'for')) this.nameNext = true;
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

/** What a backslash does to a quote mark after it: `escapes` it, or nothing, as the `end` of a text in single quotes or in a Windows path (`folder`, or `variable` if it starts with one). */
type Backslash = 'escapes' | 'end' | 'folder' | 'variable';

/** The quote around an argument. */
interface Quote {
  readonly mark: string;
  readonly backslash: Backslash;
}

/** A quoted text that is run, or brackets: what comes after its end belongs to `outer` again. */
interface Frame {
  readonly closer: string;
  readonly outer: Command;
  readonly quote: Quote | null;
  readonly backslash: Backslash;
  readonly output: Output;
  /** What is inside stands where the outer command's name does. */
  readonly isName: boolean;
  /** A text in single quotes that is run is around it. */
  readonly inSingles: boolean;
  /** The commands in it are those after this many. */
  readonly from: number;
  /** `input` and `groups` of the commands around it. */
  readonly input: Command | null;
  readonly groups: Groups | null;
}

/** Commands between two words, or between curly brackets. */
interface Group {
  /** The commands in it are those after this many. */
  readonly from: number;
  /** `input` of the commands around it. */
  readonly input: Command | null;
}

/** The open groups by the word that ends them, the innermost one last. */
type Groups = Map<string, Group[]>;

const GROUP_ENDS: ReadonlyMap<string, string> = new Map([['if', 'fi'], ['case', 'esac'], ...names('for while until select').map((name) => [name, 'done'] as const)]);

const ESCAPED_QUOTE = '\\"';
/** A single quote inside a text in single quotes, and one inside a text in those. */
const SECOND_SINGLE = "'\\''";
const THIRD_SINGLE = `${SECOND_SINGLE}\\${SECOND_SINGLE}${SECOND_SINGLE}`;
/** How they are written, the longest first. */
const INNER_SINGLES: readonly { readonly written: string; readonly mark: string }[] = [
  { written: THIRD_SINGLE, mark: THIRD_SINGLE },
  { written: `'"'"'`, mark: SECOND_SINGLE },
  { written: SECOND_SINGLE, mark: SECOND_SINGLE },
];
const QUOTES: ReadonlySet<string> = new Set([ESCAPED_QUOTE, SECOND_SINGLE, THIRD_SINGLE, '"', "'"]);
const BREAKS_WORD = new Set([' ', '\t', '\r', '\n', ';', '|', '&', '(', ')', '{', '}', '<', '>', '`', '"', "'"]);

/**
 * Calls `ended` with each command once its last word is read, so a command inside another one comes
 * first. `ended` answers what that command hands on.
 */
export function readCommands(text: string, ended: (command: Command) => ReadonlySet<HandsOn>): void {
  const frames: Frame[] = [];
  const lastAt = new Map<string, number>([...QUOTES, '`'].map((mark) => [mark, text.lastIndexOf(mark)]));
  for (const { written, mark } of INNER_SINGLES) lastAt.set(mark, Math.max(lastAt.get(mark) ?? -1, text.lastIndexOf(written)));
  const closesLater = (mark: string, from: number) => (lastAt.get(mark) ?? -1) >= from;

  const innermost = () => (frames.length > 0 ? frames[frames.length - 1] : null);
  const inside = (closer: string) => innermost()?.closer === closer;
  const inSingles = () => innermost()?.inSingles === true;

  let command = new Command();
  let quote = null as Quote | null;
  let quotedStart = false;
  let afterRedirect = false;
  let wordAt = -1;
  /** True once something of the word being read was already added. */
  let glued = false;
  /** The command of the line above, until this line has a word: a pipe here reads it in PowerShell. */
  let above: Command | null = null;
  /** What came through a pipe into the brackets around: each command in them can read it. */
  let input: Command | null = null;
  /** The groups open in the innermost brackets. */
  let groups = null as Groups | null;
  /** How many commands have ended, and at which of them each thing was last handed on. */
  let count = 0;
  const lastHandedOn = new Map<HandsOn, number>();
  /** The pipe a comment follows: a command on the next line reads it. */
  let beforeComment: Command | null = null;

  const endCommand = () => {
    count += 1;
    command.handsOn = ended(command);
    for (const what of command.handsOn) lastHandedOn.set(what, count);
  };
  /** Gives a command what those after the first `from` hand on. */
  const give = (to: Command, from: number, as: Output) => {
    for (const [what, at] of lastHandedOn) if (at > from) to.take(what, as);
  };
  const openGroup = (closer: string, isCommand: boolean) => {
    groups ??= new Map();
    const open = groups.get(closer) ?? [];
    groups.set(closer, open);
    open.push({ from: count, input });
    if (isCommand) input = command.pipedFrom;
  };
  /** Ends the innermost group at the command being read. */
  const endGroup = ({ from, input: around }: Group) => {
    give(command, from, 'text');
    command.endsGroup = true;
    input = around;
  };
  const endPiece = (end: number) => {
    if (wordAt < 0) return;
    const piece = text.slice(wordAt, end);
    if (quote !== null) command.addQuoted(piece, wordAt, quotedStart);
    else if (glued || afterRedirect) command.addGlued(piece, wordAt, text[end], glued);
    else {
      const isFirst = command.expectsName;
      command.add(piece, wordAt, text[end]);
      const closer = isFirst ? GROUP_ENDS.get(piece) : undefined;
      if (closer) openGroup(closer, true);
      const group = isFirst ? groups?.get(piece)?.pop() : undefined;
      if (group) endGroup(group);
    }
    quotedStart = false;
    afterRedirect = false;
    // A quoted text after `--command=` is that command.
    glued = GIVES_COMMAND.exec(piece)?.[0] !== piece;
    wordAt = -1;
    if (command.words.length === 1 && command.pipedFrom !== null && piece.startsWith('#')) beforeComment = command.pipedFrom;
  };
  const next = (from = input, called = false) => {
    endCommand();
    command = new Command(from, called);
    glued = false;
    afterRedirect = false;
  };
  /** What a pipe brings into the innermost brackets. */
  const pipedIn = () => {
    const frame = innermost();
    return frame === null || frame.isName ? null : frame.outer.pipedFrom;
  };
  const open = (closer: string, output: Frame['output'], isName: boolean, onlyReads = false, backslash: Backslash = 'escapes') => {
    frames.push({ closer, outer: command, quote, backslash, output, isName, inSingles: closer === "'" || inSingles(), from: count, input, groups });
    input = pipedIn();
    groups = null;
    command = new Command(input, isName && command.called, onlyReads);
    quote = null;
    glued = false;
    afterRedirect = false;
  };
  const close = () => {
    const frame = frames.pop() as Frame;
    endCommand();
    if (frame.closer === ')') {
      frame.outer.endsGroup = true;
      frame.outer.startInside = command.start;
    }
    command = frame.outer;
    give(command, frame.from, frame.output);
    input = frame.input;
    groups = frame.groups;
    if (frame.isName) command.givenInside();
    quote = frame.quote;
    glued = true;
  };
  const endOfBraces = (from: number) => {
    BRACES_IN_WORD.lastIndex = from;
    return BRACES_IN_WORD.test(text) ? BRACES_IN_WORD.lastIndex - 1 : from;
  };
  const openOutput = (closer: string, at: number) => {
    const isName = quote === null && !glued && command.expectsName;
    // What the brackets give back may be the value or operand a wrapper waits for.
    if (quote === null && !glued && !isName) command.add('', at);
    open(closer, isName ? 'name' : 'text', isName);
  };
  const innerSingle = (at: number) =>
    text[at] === "'" && inSingles() && quote?.mark !== "'" ? INNER_SINGLES.find(({ written }) => text.startsWith(written, at)) : undefined;
  const newLine = () => {
    const from = beforeComment ?? input;
    beforeComment = null;
    // Text after a quote mark nobody closed on its line, such as an apostrophe, still starts a command on the next one.
    if (quote !== null) {
      const { mark, backslash } = quote;
      quote = null;
      open(mark, 'text', false, false, backslash);
    } else if (command.words.length > 0 || command.endsGroup) {
      above = command;
      next(from);
    } else if (command.pipedFrom === null) next();
    // After a pipe the command may come on a later line.
    else glued = false;
  };

  const openQuote = (mark: string, at: number, after: number) => {
    if (!closesLater(mark, after)) return;
    const startsLike = (folder: RegExp) => {
      folder.lastIndex = after;
      return folder.test(text);
    };
    const backslash = startsLike(WINDOWS_FOLDER) ? 'folder' : startsLike(VARIABLE_FOLDER) ? 'variable' : !mark.endsWith('"') && text[at - 1] !== '$' ? 'end' : 'escapes';
    if (!glued && command.expectsName && !command.comparesQuote(text, after)) {
      open(mark, 'text', true, false, backslash);
      return;
    }
    // The quoted text is one argument: its first word may be the value or operand a wrapper waits for.
    if (!glued) command.add('', after);
    quote = { mark, backslash };
    quotedStart = true;
    glued = true;
  };
  const meetQuote = (mark: string, at: number, after: number) => {
    if (quote?.mark === mark) {
      quote = null;
    } else if (inside(mark)) {
      quote = null;
      close();
    } else if (quote === null) openQuote(mark, at, after);
  };

  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      const following = text[i + 1];
      const { backslash } = quote ?? innermost() ?? { backslash: 'escapes' };
      const inFolder = backslash === 'folder' || backslash === 'variable';
      // Only in an argument: a text that is run is the path of a program.
      const breaksAfterVariable = backslash === 'variable' && quote !== null && following === 'n';
      if (following === '\n' || (following === '\r' && text[i + 2] === '\n')) {
        endPiece(i);
        if (quote === null) glued = false;
        i += following === '\n' ? 1 : 2;
      } else if (following === '"' && (!inFolder || (quote?.mark ?? innermost()?.closer) !== '"') && quote?.mark !== "'") {
        endPiece(i);
        if (quote?.mark !== '"') meetQuote(ESCAPED_QUOTE, i, i + 2);
        i += 1;
      } else if ((following === 'n' || following === 'r') && (!inFolder || breaksAfterVariable) && (quote !== null || QUOTES.has(innermost()?.closer ?? ''))) {
        // A line break written out, as in $'cd /srv\nhalt'.
        endPiece(i);
        if (quote === null) next();
        else quotedStart = true;
        i += 1;
      } else {
        if (wordAt < 0) wordAt = i;
        // Two backslashes stand for one, except in front of a line break written out.
        const isPair = following === '\\' && !'nr'.includes(text[i + 2] ?? '-');
        const escaped = quote === null || backslash === 'escapes' ? innerSingle(i + 1) : undefined;
        if (escaped) i += escaped.written.length;
        else if (isPair || (BREAKS_WORD.has(following) && !inFolder && !(following === "'" && backslash === 'end'))) i += 1;
      }
      continue;
    }
    if (!BREAKS_WORD.has(c)) {
      if (c === '$' && text[i + 1] === '(') {
        endPiece(i);
        if (quote?.mark === "'") continue;
        openOutput(')', i);
        i += 1;
        continue;
      }
      if (c === '$' && wordAt < 0 && (text[i + 1] === "'" || text[i + 1] === '"')) continue;
      if (wordAt < 0) wordAt = i;
      if (c === '$' && text[i + 1] === '{') i = endOfBraces(i);
      continue;
    }
    const braces = c === '{' ? endOfBraces(i) : i;
    if (braces > i) {
      if (wordAt < 0) wordAt = i;
      i = braces;
      continue;
    }
    endPiece(i);
    if (c === ' ' || c === '\t') {
      if (quote === null) glued = false;
    } else if (c === '\n' || c === '\r') {
      newLine();
    } else if (c === '"' || c === "'") {
      const { written, mark } = innerSingle(i) ?? { written: c, mark: c };
      meetQuote(mark, i, i + written.length);
      i += written.length - 1;
    } else if (c === '`') {
      if (quote?.mark === "'") continue;
      if (inside('`')) close();
      else if (closesLater('`', i + 1)) openOutput('`', i);
    } else if (quote !== null) {
      quotedStart = c === ';' || c === '|' || c === '&' || c === '(' || c === '{';
    } else if (c === '(') {
      const before = text[i - 1];
      FOREACH_IN.lastIndex = i;
      if (command.testsNext && FOREACH_IN.test(text)) command.powershell = true;
      open(')', before === '<' || before === '>' ? 'file' : 'text', false, before === '(' || command.testsNext);
    } else if (c === ')' && inside(')')) {
      close();
    } else if (c === '<' || c === '>') {
      glued = false;
      // The word after `<<<` is a text, which a shell runs.
      afterRedirect = !text.startsWith('<<<', i - 2);
    } else if (c === '|') {
      const or = text[i + 1] === '|';
      const both = text[i + 1] === '&';
      const from: Command = command.words.length === 0 && !command.endsGroup && above !== null ? above : command;
      above = null;
      next(or ? input : from);
      if (or || both) i += 1;
    } else if (c === '&') {
      if (text[i - 1] === '>' || text[i + 1] === '>') continue;
      const and = text[i + 1] === '&';
      next(input, !and);
      if (and) i += 1;
    } else {
      if (c === '{') openGroup('}', command.words.length === 0);
      // PowerShell ends a group here; in bash a `}` after a command's words is one more word, and the group goes on.
      const mayGoOn = command.words.length > 0 && !command.endsGroup;
      next();
      const group = c === '}' ? groups?.get(c)?.pop() : undefined;
      if (group) endGroup(mayGoOn ? { ...group, input } : group);
    }
  }
  endPiece(text.length);
  while (frames.length > 0) close();
  endCommand();
}

/** The parts of a text with a value between each two. */
export const joinParts = (parts: readonly string[], values: readonly string[]): string => parts.reduce((text, part, i) => text + values[i - 1] + part);

const PLACES: readonly Word['place'][] = ['start', 'quoted', 'argument'];
/** More than the words of one command. */
const WORDS = 2 ** 20;

/** How the parts of a text are read with these values between them: the command, word and quotes of each character, then how many words each command has. */
function layoutOf(parts: readonly string[], values: readonly string[]): number[] {
  const text = withPlainBlanks(joinParts(parts, values));
  const cells = new Array<number>(text.length).fill(-1);
  const counts: number[] = [];
  let comments = 0;
  readCommands(text, ({ words }) => {
    let count = 0;
    for (const { text: piece, at, place, inQuotes, glued } of words) {
      if (!glued) count += 1;
      if (!glued && piece.startsWith('#')) comments += 1;
      cells.fill(((counts.length * WORDS + count) * PLACES.length + PLACES.indexOf(place)) * 2 + Number(inQuotes), at, at + piece.length);
    }
    counts.push(count);
    return NOTHING;
  });
  let from = 0;
  const own = parts.flatMap((part, i) => {
    const start = from;
    from += part.length + (values[i]?.length ?? 0);
    return cells.slice(start, start + part.length);
  });
  return [...own, comments, ...counts];
}

/** A word and every quote mark: a mark left open before them closes here. */
const CLOSING = ` x'"\``;

/** Whether each value stays inside the word it is put in: the text around it is read as with a plain word there. */
export function staysInWord(parts: readonly string[], values: readonly string[]): boolean {
  return ['', CLOSING].every((end) => {
    const around = parts.map((part, i) => (i === parts.length - 1 ? part + end : part));
    const plain = layoutOf(around, values.map(() => '_'));
    const filled = layoutOf(around, values);
    return plain.length === filled.length && plain.every((cell, i) => cell === filled[i]);
  });
}
