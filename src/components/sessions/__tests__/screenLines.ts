import { terminalPicture } from "../TerminalView";

const ANY_WIDTH = 500;

/** The words of the newest `rows` lines a session's terminal shows; null with no terminal. */
export function screenLines(sessionId: string, rows: number): string[] | null {
  return terminalPicture(sessionId, rows, ANY_WIDTH)?.map((line) => line.map((run) => run.text).join("")) ?? null;
}
