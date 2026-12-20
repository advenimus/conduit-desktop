/** Reads the agent link the app left for this user, refusing a link file anyone else could have written or read. */

import fs from 'node:fs';
import os from 'node:os';
import { linkFilePath, linkFileProblem, parseLink, windowsLocalAppData, type AgentLink } from './link-file.js';

export interface LinkReader {
  readonly platform: NodeJS.Platform;
  readonly uid: number | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
}

// Never follow a link someone put in the file's place, and never wait on a FIFO there.
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

function currentReader(): LinkReader {
  return { platform: process.platform, uid: process.getuid?.(), env: process.env, home: os.homedir() };
}

function untrusted(file: string, problem: string): Error {
  return new Error(`The Conduit link file ${file} ${problem}. The agent helper only uses a link file private to this user.`);
}

function openLink(file: string): number {
  try {
    return fs.openSync(file, OPEN_FLAGS);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new Error('Conduit app is not running (no agent link found)');
    if (code === 'ELOOP') throw untrusted(file, 'is not a regular file');
    throw new Error(`Could not read the Conduit link file ${file}: ${(e as Error).message}`);
  }
}

/** The address and key of this user's running Conduit app, for the address the helper was configured with. */
export function readAgentLink(address: string, reader: LinkReader = currentReader()): AgentLink {
  const file = linkFilePath(address, windowsLocalAppData(reader.env, reader.home));
  const fd = openLink(file);
  try {
    const stat = fs.fstatSync(fd);
    const problem = linkFileProblem({ isFile: stat.isFile(), uid: stat.uid, mode: stat.mode }, reader);
    if (problem) throw untrusted(file, problem);
    const link = parseLink(fs.readFileSync(fd, 'utf8'));
    if (!link) throw new Error(`${file} is not a valid Conduit link file`);
    return link;
  } finally {
    fs.closeSync(fd);
  }
}
