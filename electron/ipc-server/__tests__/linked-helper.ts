/** Test stand-in for the agent helper: proves the link the app wrote, then sends one request line. */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { LINK_FILE_NAME, parseLink } from '../../services/agent-link/link-file.js';
import { helloLine, helperProof, newChallenge, readAnswer } from '../../services/agent-link/link-proof.js';

export interface LinkedCall {
  readonly socket: net.Socket;
  /** Every line the app wrote after its link answer. */
  readonly lines: Array<Record<string, unknown>>;
  readonly ended: Promise<void>;
}

export function sendLinked(socketPath: string, request: Record<string, unknown>): LinkedCall {
  const link = parseLink(fs.readFileSync(path.join(path.dirname(socketPath), LINK_FILE_NAME), 'utf8'));
  if (!link) throw new Error('no agent link next to the socket');
  const socket = net.createConnection(link.address);
  socket.setEncoding('utf8');
  const challenge = newChallenge();
  const lines: Array<Record<string, unknown>> = [];
  let linked = false;
  let data = '';
  socket.on('connect', () => socket.write(helloLine(challenge)));
  socket.on('data', (chunk: string) => {
    data += chunk;
    let i: number;
    while ((i = data.indexOf('\n')) !== -1) {
      const line = data.slice(0, i);
      data = data.slice(i + 1);
      if (linked) {
        lines.push(JSON.parse(line));
        continue;
      }
      const appChallenge = readAnswer(link.key, challenge, line);
      if (appChallenge === null) throw new Error('the app did not prove the link key');
      linked = true;
      socket.write(`${JSON.stringify({ ...request, link: helperProof(link.key, appChallenge) })}\n`);
    }
  });
  const ended = new Promise<void>((resolve, reject) => {
    socket.on('end', () => resolve());
    socket.on('error', reject);
  });
  return { socket, lines, ended };
}
