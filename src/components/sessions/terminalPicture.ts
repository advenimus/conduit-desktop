import type { IBufferCell, IBufferLine, ITheme, Terminal } from "@xterm/xterm";

/** A stretch of letters that look the same. A color that is absent is the terminal's own. */
export interface PictureRun {
  readonly text: string;
  readonly color?: string;
  readonly background?: string;
  readonly bold?: boolean;
  readonly dim?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
}

export type PictureLine = readonly PictureRun[];

type PicturedTerminal = Pick<Terminal, "buffer" | "rows" | "options">;

const NAMED_COLORS = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const satisfies readonly (keyof ITheme)[];
const BRIGHT = 8;
/** Of the 256 numbered colors, the named ones come first, then a cube of 6 x 6 x 6, then 24 grays. */
const FIRST_IN_CUBE = NAMED_COLORS.length;
const FIRST_GRAY = 232;
const CUBE_STEPS = [0, 95, 135, 175, 215, 255];

const rgb = (red: number, green: number, blue: number) => `rgb(${red}, ${green}, ${blue})`;

function numberedColor(index: number, theme: ITheme): string | undefined {
  if (index < FIRST_IN_CUBE) return theme[NAMED_COLORS[index]];
  if (index >= FIRST_GRAY) {
    const gray = 8 + (index - FIRST_GRAY) * 10;
    return rgb(gray, gray, gray);
  }
  const inCube = index - FIRST_IN_CUBE;
  return rgb(CUBE_STEPS[Math.floor(inCube / 36)], CUBE_STEPS[Math.floor(inCube / 6) % 6], CUBE_STEPS[inCube % 6]);
}

const packedColor = (value: number) => rgb((value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff);

function letterColor(cell: IBufferCell, { theme = {}, drawBoldTextInBrightColors = true }: Terminal["options"]): string | undefined {
  if (cell.isFgDefault()) return undefined;
  if (cell.isFgRGB()) return packedColor(cell.getFgColor());
  const index = cell.getFgColor();
  return numberedColor(cell.isBold() && drawBoldTextInBrightColors && index < BRIGHT ? index + BRIGHT : index, theme);
}

function backColor(cell: IBufferCell, { theme = {} }: Terminal["options"]): string | undefined {
  if (cell.isBgDefault()) return undefined;
  return cell.isBgRGB() ? packedColor(cell.getBgColor()) : numberedColor(cell.getBgColor(), theme);
}

/** How the cell looks, without its letters; only what differs from plain text is named. */
function lookOf(cell: IBufferCell, options: Terminal["options"]): Omit<PictureRun, "text"> {
  const inverse = cell.isInverse() !== 0;
  const letters = letterColor(cell, options);
  const back = backColor(cell, options);
  const color = inverse ? back ?? options.theme?.background : letters;
  const background = inverse ? letters ?? options.theme?.foreground : back;
  return {
    ...(color ? { color } : {}),
    ...(background ? { background } : {}),
    ...(cell.isBold() ? { bold: true } : {}),
    ...(cell.isDim() ? { dim: true } : {}),
    ...(cell.isItalic() ? { italic: true } : {}),
    ...(cell.isUnderline() ? { underline: true } : {}),
  };
}

const sameLook = (a: Omit<PictureRun, "text">, b: Omit<PictureRun, "text">) =>
  a.color === b.color && a.background === b.background && a.bold === b.bold && a.dim === b.dim && a.italic === b.italic && a.underline === b.underline;

/** Without what cannot be seen at its end: spaces with no color behind them. */
function trimmed(runs: PictureRun[]): PictureLine {
  const last = runs[runs.length - 1];
  if (!last || last.background || last.underline) return runs;
  const text = last.text.trimEnd();
  if (text === last.text) return runs;
  return text === "" ? trimmed(runs.slice(0, -1)) : [...runs.slice(0, -1), { ...last, text }];
}

function readLine(line: IBufferLine, columns: number, reused: IBufferCell, options: Terminal["options"]): PictureLine {
  const runs: PictureRun[] = [];
  for (let column = 0; column < Math.min(columns, line.length); column++) {
    const cell = line.getCell(column, reused);
    // The second half of a wide letter is a cell of its own with no width.
    if (!cell || cell.getWidth() === 0) continue;
    const text = cell.isInvisible() ? " " : cell.getChars() || " ";
    const look = lookOf(cell, options);
    const previous = runs[runs.length - 1];
    if (previous && sameLook(previous, look)) runs[runs.length - 1] = { ...previous, text: previous.text + text };
    else runs.push({ text, ...look });
  }
  return trimmed(runs);
}

/** The newest `rows` lines the terminal shows, each cut to `columns`, in the colors it shows them in. Empty lines after the last one are not lines. */
export function readTerminalPicture(terminal: PicturedTerminal, rows: number, columns: number): PictureLine[] {
  const buffer = terminal.buffer.active;
  const reused = buffer.getNullCell();
  const lines: PictureLine[] = [];
  for (let row = buffer.baseY + terminal.rows - 1; row >= buffer.baseY && lines.length < rows; row--) {
    const line = buffer.getLine(row);
    const read = line ? readLine(line, columns, reused, terminal.options) : [];
    if (read.length > 0 || lines.length > 0) lines.push(read);
  }
  return lines.reverse();
}

/** The pictures read of a terminal since it last changed, and the colors they were read in. */
interface Kept {
  theme: ITheme | undefined;
  bright: boolean | undefined;
  /** By size: a Home card and a chat's card ask the same terminal for different ones. */
  readonly pictures: Map<string, PictureLine[]>;
}

const keptOf = new WeakMap<Terminal, Kept>();

function watch(terminal: Terminal): Kept {
  const known = keptOf.get(terminal);
  if (known) return known;
  const kept: Kept = { theme: undefined, bright: undefined, pictures: new Map() };
  const forget = () => kept.pictures.clear();
  terminal.onWriteParsed(forget);
  terminal.onResize(forget);
  // clear() tells of itself only by scrolling.
  terminal.onScroll(forget);
  keptOf.set(terminal, kept);
  return kept;
}

/**
 * The terminal's picture, read from its lines only when it was written to, resized or cleared, or took other colors,
 * since the last time. A card asks once a second, and a silent terminal costs more to read than to leave alone.
 */
export function terminalPictureNow(terminal: Terminal, rows: number, columns: number): PictureLine[] {
  const kept = watch(terminal);
  const { theme, drawBoldTextInBrightColors: bright } = terminal.options;
  if (theme !== kept.theme || bright !== kept.bright) {
    kept.pictures.clear();
    kept.theme = theme;
    kept.bright = bright;
  }
  const size = `${rows}x${columns}`;
  const picture = kept.pictures.get(size) ?? readTerminalPicture(terminal, rows, columns);
  kept.pictures.set(size, picture);
  return picture;
}
