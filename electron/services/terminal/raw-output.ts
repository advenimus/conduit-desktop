/**
 * A session's raw output, escape sequences included, for older MCP clients. It is kept in the pieces
 * it came in and split into lines only when read: nearly every session is never read this way.
 */

import { withPlainLineEnds } from './ansi.js';

const MAX_LINES = 10_000;
const DRAINED_LINES = 1_000;
/** Characters kept per session, so a line that never ends does not grow for ever. */
const MAX_CHARS = 4 * 1024 * 1024;
/** How far the open line may go past that, so that small chunks do not each go over the whole line. */
const OPEN_SLACK = MAX_CHARS / 16;

interface Piece {
  /** Whole lines, each with its line end. */
  readonly text: string;
  readonly lines: number;
}

function countLines(text: string): number {
  let count = 0;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count += 1;
  return count;
}

/** How many lines are kept: past MAX_LINES the oldest DRAINED_LINES go at once. */
function keptOf(lines: number): number {
  if (lines <= MAX_LINES) return lines;
  const over = lines - MAX_LINES - 1;
  return MAX_LINES + 1 - DRAINED_LINES + (over % DRAINED_LINES);
}

/** A bare carriage return starts the line over. */
const afterReturn = (line: string): string => line.slice(line.lastIndexOf('\r') + 1);

const linesOf = (piece: Piece): string[] => piece.text.split('\n').slice(0, -1).map(afterReturn);

export class RawOutput {
  private readonly pieces: Piece[] = [];
  private pieceLines = 0;
  private pieceChars = 0;
  /** Lines a read may return; the oldest piece can hold a few more. */
  private kept = 0;
  /** The line still being written, since its last carriage return. */
  private open: string[] = [];
  private openChars = 0;
  /** The last chunk ended in carriage returns; the next one says whether they start the line over or end it. */
  private returnHeld = false;

  append(data: string): void {
    if (data === '') return;
    const joined = withPlainLineEnds(this.returnHeld ? `\r${data}` : data);
    this.returnHeld = joined.endsWith('\r');
    const text = this.returnHeld ? joined.slice(0, -1) : joined;
    const end = text.lastIndexOf('\n') + 1;
    if (end > 0) {
      this.close(text.slice(0, end));
      this.write(text.slice(end));
    } else {
      this.write(text);
    }
    this.trim();
  }

  /** The last `lines` lines, the one still being written among them unless it is empty. */
  read(lines: number): string {
    const current = this.current();
    const all = current ? [...this.lastLines(lines), current] : this.lastLines(lines);
    return all.slice(Math.max(0, all.length - lines)).join('\n');
  }

  private write(text: string): void {
    const returned = text.lastIndexOf('\r');
    if (returned !== -1) {
      this.open = [];
      this.openChars = 0;
    }
    const rest = text.slice(returned + 1);
    if (rest === '') return;
    this.open.push(rest);
    this.openChars += rest.length;
  }

  private close(text: string): void {
    const whole = (this.current() + text).slice(-MAX_CHARS);
    const piece = { text: whole, lines: countLines(whole) };
    this.pieces.push(piece);
    this.pieceLines += piece.lines;
    this.pieceChars += whole.length;
    this.kept = keptOf(this.kept + piece.lines);
    this.open = [];
    this.openChars = 0;
  }

  private current(): string {
    return this.open.join('').slice(-MAX_CHARS);
  }

  private trim(): void {
    if (this.openChars > MAX_CHARS + OPEN_SLACK) {
      this.open = [this.current()];
      this.openChars = MAX_CHARS;
    }
    while (this.pieces.length > 0 && this.oldestIsSpare()) {
      const oldest = this.pieces.shift()!;
      this.pieceLines -= oldest.lines;
      this.pieceChars -= oldest.text.length;
    }
    this.kept = Math.min(this.kept, this.pieceLines);
  }

  private oldestIsSpare(): boolean {
    return this.pieceLines - this.pieces[0].lines >= this.kept || this.pieceChars + this.openChars > MAX_CHARS;
  }

  /** At least the last `lines` whole lines, or every line kept when there are fewer. */
  private lastLines(lines: number): string[] {
    const asked = Math.max(0, Math.ceil(lines));
    // An older client may name no number: it gets every line.
    const wanted = Number.isNaN(asked) ? this.kept : Math.min(this.kept, asked);
    let found = 0;
    let first = this.pieces.length;
    while (first > 0 && found < wanted) {
      first -= 1;
      found += this.pieces[first].lines;
    }
    return wanted === 0 ? [] : this.pieces.slice(first).flatMap(linesOf).slice(-wanted);
  }
}
