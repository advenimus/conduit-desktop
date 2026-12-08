/**
 * Test stand-in for the app's side of the agent link: writes a link file next to the socket and
 * answers the helper's hello, so a stub server's own handler sees only the request line.
 */

import fs from 'node:fs';
import path from 'node:path';
import type net from 'node:net';
import { answerLine, helperProof, newChallenge, newLinkKey, parseHello, proofMatches } from '../agent-link/link-proof.js';
import { formatLink, LINK_FILE_NAME } from '../agent-link/link-file.js';

export interface LinkedApp {
  readonly key: string;
  /** Requests whose link proof did not match; the handler never sees them. */
  readonly refused: string[];
  wrap(handler: (socket: net.Socket) => void): (socket: net.Socket) => void;
}

export function linkedApp(socketPath: string, key = newLinkKey()): LinkedApp {
  const file = path.join(path.dirname(socketPath), LINK_FILE_NAME);
  fs.writeFileSync(file, formatLink({ address: socketPath, key }), { mode: 0o600 });
  const refused: string[] = [];
  const wrap = (handler: (socket: net.Socket) => void) => (socket: net.Socket) => {
    socket.setEncoding('utf8');
    const appChallenge = newChallenge();
    let data = '';
    let greeted = false;
    const onData = (chunk: string) => {
      data += chunk;
      let newline: number;
      while ((newline = data.indexOf('\n')) !== -1) {
        const line = data.slice(0, newline);
        data = data.slice(newline + 1);
        if (!greeted) {
          const challenge = parseHello(line);
          if (!challenge) return void socket.destroy();
          greeted = true;
          socket.write(answerLine(key, challenge, appChallenge));
          continue;
        }
        const { link, ...request } = JSON.parse(line) as Record<string, unknown>;
        if (!proofMatches(helperProof(key, appChallenge), link)) {
          refused.push(line);
          return void socket.destroy();
        }
        socket.removeListener('data', onData);
        socket.pause();
        socket.unshift(`${JSON.stringify(request)}\n${data}`);
        handler(socket);
        socket.resume();
        return;
      }
    };
    socket.on('data', onData);
  };
  return { key, refused, wrap };
}
