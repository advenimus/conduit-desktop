import type { Readable } from 'node:stream';
import { LineReader } from '../agent-link/line-reader.js';

/**
 * Calls `onLine` with each newline-ended line the WebView2 helper writes to its pipe. The pipe is
 * decoded as one UTF-8 stream, so a character whose bytes arrive in two chunks stays whole.
 */
export function readPipeLines(pipe: Readable, onLine: (line: string) => void): void {
  const reader = new LineReader();
  pipe.setEncoding('utf8');
  pipe.on('data', (text: string) => {
    for (const line of reader.push(text)) onLine(line);
  });
}
