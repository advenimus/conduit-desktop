import { HIDE_NOTHING, ROOM_FOR_SECRET } from '../secrets/hide-secrets.js';
import { toPlainText } from './ansi.js';

export interface CapturedOutput {
  text: string;
  truncated: boolean;
  omittedLines: number;
}

const lineEnds = (text: string): number => text.split('\n').length - 1;

/**
 * Keeps the first `headMax` and last `tailMax` characters of a stream so a
 * command that prints megabytes can't exhaust memory or flood the agent.
 */
export class OutputCapture {
  private head = '';
  private tail = '';
  private omittedChars = 0;
  private omittedLines = 0;

  constructor(
    private readonly headMax: number,
    private readonly tailMax: number,
  ) {}

  append(text: string): void {
    let rest = text;
    const room = this.headMax + ROOM_FOR_SECRET - this.head.length;
    if (room > 0) {
      this.head += rest.slice(0, room);
      rest = rest.slice(room);
    }
    if (!rest) return;
    this.tail += rest;
    const kept = this.tailMax + ROOM_FOR_SECRET;
    if (this.tail.length > kept * 2) this.dropTail(this.tail.length - kept);
  }

  render(hide = HIDE_NOTHING): CapturedOutput {
    const whole = this.omittedChars === 0;
    const first = hide(toPlainText(whole ? this.head + this.tail : this.head));
    if (whole && first.length <= this.headMax + this.tailMax) return { text: first, truncated: false, omittedLines: 0 };
    const last = whole ? first : hide(toPlainText(this.tail));
    // Where the text was cut on the way in, a part of a secret may be left: it lies in the room kept there.
    const roomIn = (end: string) => (whole ? 0 : toPlainText(end).length);
    const headPart = first.slice(0, Math.max(0, Math.min(this.headMax, first.length - roomIn(this.head.slice(-ROOM_FOR_SECRET)))));
    const tailPart = last.slice(Math.max(roomIn(this.tail.slice(0, ROOM_FOR_SECRET)), last.length - this.tailMax));
    // Cut back to whole lines on both sides of the gap.
    const head = headPart.slice(0, headPart.lastIndexOf('\n') + 1 || headPart.length);
    const tail = tailPart.slice(tailPart.indexOf('\n') + 1);
    const omittedLines = this.omittedLines + lineEnds(first) + (whole ? 0 : lineEnds(last)) - lineEnds(head) - lineEnds(tail);
    return { text: `${head.replace(/\n$/, '')}\n[... ${omittedLines} lines omitted ...]\n${tail}`, truncated: true, omittedLines };
  }

  private dropTail(count: number): void {
    const dropped = this.tail.slice(0, count);
    this.tail = this.tail.slice(count);
    this.omittedChars += dropped.length;
    this.omittedLines += dropped.split('\n').length - 1;
  }
}
