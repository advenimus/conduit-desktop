/**
 * Splits a text into the commands it holds, for the shells an agent may write for: Unix shells,
 * PowerShell, cmd and network gear. It knows just enough to tell a command's name from its
 * arguments: a quoted text is an argument, unless it stands where a command's name does or a shell
 * is told to run it. One pass, so the time grows with the length of the text only.
 */
import { names } from './command-wrappers.js';
import { Command, GIVES_COMMAND, NOTHING, type HandsOn, type Output, type Word } from './shell-command.js';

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

/** What a backslash does to a quote mark after it: `escapes` it, or nothing, as the `end` of a text in single quotes or in a Windows path (`folder`, or `variable` if it starts with one). */
type Backslash = 'escapes' | 'end' | 'folder' | 'variable';

/** What becomes of the text being read: a shell runs it, or a program is given it. In a text that `expands`, a shell still runs `$(...)`. */
type Reading = 'runs' | 'expands' | 'literal';

/** A text on the lines after its command, such as `cat <<EOF`. */
interface HereText {
  readonly mark: string;
  readonly reading: Reading;
  /** The command it is for, and those its output goes through on that line. */
  readonly readers: Command[];
  /** How many frames are around it. */
  readonly depth: number;
}

/** The lines being read of one, and what holds again after them. */
interface HereLines {
  readonly end: number;
  readonly depth: number;
  readonly reading: Reading;
  readonly groups: Groups | null;
  /** No shell reads them. */
  readonly isInput: boolean;
}

/** The quote around an argument. */
interface Quote {
  readonly mark: string;
  readonly backslash: Backslash;
  /** What it quotes is no command: it is not joined to a text that is run, nor an apostrophe that may quote nothing. */
  readonly isText: boolean;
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
  /** `reading` and `inComment` of the text around it. */
  readonly reading: Reading;
  readonly inComment: boolean;
  /** `inRunWord` of the text around it. */
  readonly inRunWord: boolean;
  /** It is `>(...)`: the commands in it read what the outer command writes. */
  readonly isSink: boolean;
  /** The place among the frames of the quoted text around it, -1 for none. A shell reads `$(...)` on its own, so none is around what is in there. */
  readonly quotedIn: number;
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

const LETTER = /^\p{L}$/u;
const HERE_TEXT = /<<-?[ \t]*(?:(['"]|'\\'')([\w.-]{1,64})\1|(\\?)([\w.-]{1,64}))/y;
/** A line that may end such a text, and the quote or bracket right after it. */
const HERE_END = /^\t*([\w.-]{1,64})(?:\r?$|(?=(['")`\\])))/gm;

/** The first of these sorted places from `from` on. */
function nextPlace(places: readonly number[], from: number): number {
  let low = 0;
  let high = places.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (places[middle] < from) low = middle + 1;
    else high = middle;
  }
  return places[low] ?? Infinity;
}

/**
 * Finds the next line after `from` that ends a text with this mark. `closer`: what ends the quotes or
 * brackets around the whole command, which may close right after the mark. Reads the lines of the text once.
 */
function hereEnds(text: string): (mark: string, from: number, closer: string) => number | null {
  let places: Map<string, number[]> | null = null;
  return (mark, from, closer) => {
    if (places === null) {
      places = new Map();
      for (const { 1: line, 2: after = '', index } of text.matchAll(HERE_END)) {
        const known = places.get(line + after);
        if (known) known.push(index);
        else places.set(line + after, [index]);
      }
    }
    const alone = nextPlace(places.get(mark) ?? [], from);
    const end = closer === '' ? alone : Math.min(alone, nextPlace(places.get(mark + closer[0]) ?? [], from));
    return end === Infinity ? null : end;
  };
}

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
/** What `2>&1` starts with: a number of a file, not a word of the command. */
const FILE_NUMBER = /^\d+$/;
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
  /** The innermost quoted text being read that a quote mark can end. */
  const quotedIn = () => {
    const frame = innermost();
    return frame !== null && QUOTES.has(frame.closer) ? frames.length - 1 : (frame?.quotedIn ?? -1);
  };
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
  /** The last of them that runs what it reads. */
  let lastReadsCode = 0;
  const lastHandedOn = new Map<HandsOn, number>();
  /** The pipe a comment follows: a command on the next line reads it. */
  let beforeComment: Command | null = null;
  let reading = 'runs' as Reading;
  /** After a `#`, until the line ends: a quote mark there opens nothing. */
  let inComment = false;
  /** The word being read started with a quoted text that is run, so all of it is. */
  let inRunWord = false;
  /** Those this line announces, and the lines of others being read, the innermost one last. */
  let announced: HereText[] = [];
  const hereLines: HereLines[] = [];
  const hereEnd = hereEnds(text);

  const startCommand = (...given: ConstructorParameters<typeof Command>) => {
    command = new Command(...given);
    command.isText = reading !== 'runs';
    command.isInput = hereLines.some((lines) => lines.isInput);
    const frame = innermost();
    command.quotedFor = frame !== null && QUOTES.has(frame.closer) ? frame.outer : (frame?.outer.quotedFor ?? null);
    inRunWord = false;
  };
  const endCommand = () => {
    count += 1;
    command.handsOn = ended(command);
    if (command.readsCode) lastReadsCode = count;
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
    else if (glued || afterRedirect || (FILE_NUMBER.test(piece) && (text[end] === '>' || text[end] === '<'))) command.addGlued(piece, wordAt, text[end], glued);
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
    startCommand(from, called);
    glued = false;
    afterRedirect = false;
  };
  /** What a pipe brings into the innermost brackets. */
  const pipedIn = () => {
    const frame = innermost();
    // What `$(which jq)` gives back is a name, and the command of that name reads the pipe.
    return frame === null || (frame.isName && !QUOTES.has(frame.closer)) ? null : frame.outer.pipedFrom;
  };
  const open = (closer: string, output: Frame['output'], isName: boolean, onlyReads = false, backslash: Backslash = 'escapes', kind: 'output' | 'sink' | null = null) => {
    frames.push({ closer, outer: command, quote, backslash, output, isName, inSingles: closer === "'" || inSingles(), from: count, input, groups, reading, inComment, inRunWord, quotedIn: kind === 'output' ? -1 : quotedIn(), isSink: kind === 'sink' });
    input = pipedIn();
    groups = null;
    startCommand(input, isName && command.called, onlyReads);
    quote = null;
    glued = false;
    afterRedirect = false;
  };
  const close = () => {
    const frame = frames.pop() as Frame;
    while (announced.length > 0 && announced[announced.length - 1].depth > frames.length) announced.pop();
    endCommand();
    if (frame.closer === ')') {
      frame.outer.endsGroup = true;
      frame.outer.startInside = command.start;
    }
    command = frame.outer;
    if (frame.isSink && lastReadsCode > frame.from) command.feedsShell = true;
    give(command, frame.from, frame.output);
    input = frame.input;
    groups = frame.groups;
    reading = frame.reading;
    inComment = frame.inComment;
    inRunWord = frame.inRunWord || frame.isName;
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
    if (!isName) command.isJoined = true;
    // What the brackets give back may be the value or operand a wrapper waits for.
    if (quote === null && !glued && !isName) command.add('', at);
    open(closer, isName ? 'name' : 'text', isName, false, 'escapes', 'output');
    if (reading === 'expands') {
      reading = 'runs';
      command.isText = false;
    }
  };
  const innerSingle = (at: number) =>
    text[at] === "'" && inSingles() && quote?.mark !== "'" ? INNER_SINGLES.find(({ written }) => text.startsWith(written, at)) : undefined;
  const newLine = () => {
    const from = beforeComment ?? input;
    beforeComment = null;
    // Text after a quote mark nobody closed on its line, such as an apostrophe, still starts a command on the next one.
    if (quote !== null) {
      const { mark, backslash, isText } = quote;
      quote = null;
      open(mark, 'text', false, false, backslash);
      if (reading === 'runs' && isText) reading = mark.endsWith('"') ? 'expands' : 'literal';
      if (reading !== 'runs') {
        input = null;
        startCommand();
      }
    } else if (command.words.length > 0 || command.endsGroup) {
      above = command;
      next(from);
    } else if (command.pipedFrom === null) next();
    // After a pipe the command may come on a later line.
    else glued = false;
  };

  /** The readers of the last text announced, if `last` is the last of them. */
  const readersUpTo = (last: Command) => {
    const readers = announced[announced.length - 1]?.readers;
    return readers?.[readers.length - 1] === last ? readers : undefined;
  };
  const announceHereText = (at: number) => {
    HERE_TEXT.lastIndex = at;
    const [, quoted, inQuotes, escaped, plain] = HERE_TEXT.exec(text) ?? [];
    const mark = inQuotes ?? plain;
    if (mark !== undefined) announced.push({ mark, reading: quoted || escaped ? 'literal' : 'expands', readers: readersUpTo(command) ?? [command], depth: frames.length });
  };
  /** Starts the lines the last one announced: their quotes and groups are their own. */
  const startHereLines = (from: number) => {
    const texts = announced.filter(({ depth }) => depth === frames.length);
    announced = [];
    let end: number | null = from;
    for (const { mark } of texts) if (end !== null) end = hereEnd(mark, end, innermost()?.closer ?? '');
    if (texts.length === 0 || end === null) return;
    const readers = [...new Set(texts.map((one) => one.readers))].flat();
    hereLines.push({ end, depth: frames.length, reading, groups, isInput: !texts.every((one) => one.readers[0].isShell) });
    groups = null;
    startCommand(input);
    if (reading !== 'runs' || !readers.every((reader) => reader.readsText)) return;
    reading = texts.every((one) => one.reading === 'literal') ? 'literal' : 'expands';
    command.isText = true;
  };
  const endHereLines = (at: number) => {
    const { depth, reading: around, groups: open } = hereLines.pop() as HereLines;
    // Brackets around the text closed inside it, so it was none.
    if (frames.length < depth) return;
    endPiece(at);
    quote = null;
    while (frames.length > depth) close();
    quote = null;
    reading = around;
    groups = open;
    inComment = false;
    next();
  };

  const openQuote = (mark: string, at: number, after: number) => {
    if (inComment || !closesLater(mark, after)) return;
    const startsLike = (folder: RegExp) => {
      folder.lastIndex = after;
      return folder.test(text);
    };
    const backslash = startsLike(WINDOWS_FOLDER) ? 'folder' : startsLike(VARIABLE_FOLDER) ? 'variable' : !mark.endsWith('"') && text[at - 1] !== '$' ? 'end' : 'escapes';
    // The name of a file or the mark of a here-text names no command.
    if (!glued && !afterRedirect && command.expectsName && !command.comparesQuote(text, after)) {
      open(mark, 'text', true, false, backslash);
      return;
    }
    command.isJoined = true;
    // The quoted text is one argument: its first word may be the value or operand a wrapper waits for.
    const isApostrophe = mark === "'" && LETTER.test(text[at - 1]) && LETTER.test(text[after]);
    quote = { mark, backslash, isText: !inRunWord && !isApostrophe && command.takesQuoteAsText(glued) };
    if (afterRedirect) command.addGlued('', after, '', false);
    else if (!glued) command.add('', after);
    afterRedirect = false;
    quotedStart = true;
    glued = true;
  };
  /** How many frames stay open when this mark ends the quoted text around it; null when it ends none. */
  const quotedBy = (mark: string): number | null => {
    let i = quotedIn();
    while (i >= 0 && frames[i].closer !== mark) i = frames[i].quotedIn;
    return i >= 0 ? i : null;
  };
  const meetQuote = (mark: string, at: number, after: number) => {
    const around = quotedBy(mark);
    if (around !== null) {
      // It ends there whatever else is still open in it, such as the apostrophe of "it's".
      while (frames.length > around) {
        quote = null;
        close();
      }
    } else if (quote?.mark === mark) {
      quote = null;
    } else if (quote === null) openQuote(mark, at, after);
  };

  for (let i = 0; i < text.length; i += 1) {
    while (hereLines.length > 0 && i >= hereLines[hereLines.length - 1].end) endHereLines(i);
    const c = text[i];
    if (c === '\\') {
      const following = text[i + 1];
      const { backslash } = quote ?? innermost() ?? { backslash: 'escapes' };
      const inFolder = backslash === 'folder' || backslash === 'variable';
      // Only in an argument: a text that is run is the path of a program.
      const breaksAfterVariable = backslash === 'variable' && quote !== null && following === 'n';
      const isBreak = following === '\n' || (following === '\r' && text[i + 2] === '\n');
      // A comment ends with its line, whatever stands before the break.
      if (isBreak && inComment) endPiece(i);
      else if (isBreak) {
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
        if (inComment) next();
        else openOutput(')', i);
        i += 1;
        continue;
      }
      if (c === '$' && wordAt < 0 && (text[i + 1] === "'" || text[i + 1] === '"')) continue;
      if (c === '#' && wordAt < 0 && quote === null && !glued) inComment = true;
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
      if (quote === null) {
        glued = false;
        inRunWord = false;
      }
    } else if (c === '\n' || c === '\r') {
      inComment = false;
      newLine();
      if (announced.length > 0 && quote === null && c === '\n') startHereLines(i + 1);
    } else if (c === '"' || c === "'") {
      const { written, mark } = innerSingle(i) ?? { written: c, mark: c };
      meetQuote(mark, i, i + written.length);
      i += written.length - 1;
    } else if (c === '`') {
      if (quote?.mark === "'") continue;
      if (inComment) next();
      else if (inside('`')) close();
      else if (closesLater('`', i + 1)) openOutput('`', i);
    } else if (quote !== null) {
      quotedStart = c === ';' || c === '|' || c === '&' || c === '(' || c === '{';
    } else if (inComment && '(){}'.includes(c)) {
      // Not every shell knows comments, so a command may still start here, but nothing opens or closes.
      next();
    } else if (c === '(') {
      if (command.words.length > 0) command.isJoined = true;
      const before = text[i - 1];
      FOREACH_IN.lastIndex = i;
      if (command.testsNext && FOREACH_IN.test(text)) command.powershell = true;
      open(')', before === '<' || before === '>' ? 'file' : 'text', false, before === '(' || command.testsNext, 'escapes', before === '>' ? 'sink' : null);
    } else if (c === ')' && inside(')')) {
      close();
    } else if (c === '<' || c === '>') {
      glued = false;
      if (reading === 'runs' && !inComment && text[i - 1] !== '<') announceHereText(i);
      // The word after `<<<` is a text, which a shell runs.
      afterRedirect = !text.startsWith('<<<', i - 2);
    } else if (c === '|') {
      const or = text[i + 1] === '|';
      const both = text[i + 1] === '&';
      const from: Command = command.words.length === 0 && !command.endsGroup && above !== null ? above : command;
      above = null;
      const readers = or ? undefined : readersUpTo(from);
      next(or ? input : from);
      readers?.push(command);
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
