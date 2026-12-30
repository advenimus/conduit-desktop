import { toPlainText } from './ansi.js';

const MAX_LINES = 3;
const MAX_CHARS = 300;
const CUT = '...';

/**
 * The reason on the screen of a shell that failed before the person typed: the window swaps the terminal for that
 * screen. The window knows the first line (src/lib/errorMessages.ts), so what the server says is not read as an error.
 */
export function serverEndedReason(exitCode: number, output: string): string {
  const lines = toPlainText(output).split('\n').map((line) => line.trim()).filter(Boolean);
  const last = lines.slice(-MAX_LINES).join('\n');
  const printed = last.length > MAX_CHARS ? `${CUT}${last.slice(CUT.length - MAX_CHARS)}` : last;
  const how = `The server ended the session (exit code ${exitCode}).`;
  return printed ? `${how}\n${printed}` : how;
}
