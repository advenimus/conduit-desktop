/**
 * The agent link file: the address the app listens on and the key both sides prove, kept where only
 * this user can read it. Next to the socket on macOS and Linux; on Windows, in the user's local app data
 * folder, because a pipe name is open to every account and the app picks a new one on each start.
 * This file exists twice, in mcp/src/agent-link and electron/services/agent-link, because the MCP and
 * main-process builds cannot share a source file. A test keeps the two copies byte for byte equal: edit both.
 */

import path from 'node:path';
import { isLinkValue } from './link-proof.js';

export const LINK_FILE_NAME = 'agent-link.json';
const PIPE_PREFIX = '\\\\.\\pipe\\';
const PIPE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const OTHERS_ACCESS = 0o077;

export interface AgentLink {
  readonly address: string;
  readonly key: string;
}

export interface LinkFileStat {
  readonly isFile: boolean;
  readonly uid: number;
  readonly mode: number;
}

export interface LinkFileOwner {
  readonly platform: NodeJS.Platform;
  readonly uid: number | undefined;
}

function pipeName(address: string): string | null {
  return address.startsWith(PIPE_PREFIX) ? address.slice(PIPE_PREFIX.length) : null;
}

export function windowsLocalAppData(env: Readonly<Record<string, string | undefined>>, home: string): string {
  return env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
}

/** Where the link for a configured address lives; `localAppData` is used only for a pipe address. */
export function linkFilePath(address: string, localAppData: string): string {
  const name = pipeName(address);
  if (name === null) return path.join(path.dirname(address), LINK_FILE_NAME);
  if (!PIPE_NAME.test(name)) throw new Error(`${address} is not a valid Conduit pipe name`);
  return path.join(localAppData, name, LINK_FILE_NAME);
}

/** What the app listens on: a new pipe name for each start on Windows, the socket itself elsewhere. */
export function listenAddress(address: string, random: string): string {
  return pipeName(address) === null ? address : `${address}-${random}`;
}

export function formatLink(link: AgentLink): string {
  return JSON.stringify({ version: 1, address: link.address, key: link.key });
}

export function parseLink(text: string): AgentLink | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null) return null;
  // Any other JSON that is not an object simply has none of these fields.
  const { version, address, key } = value as Record<string, unknown>;
  if (version !== 1 || typeof address !== 'string' || address === '' || !isLinkValue(key)) return null;
  return { address, key };
}

/**
 * Why the link file cannot be trusted, or null when it can. On Windows the file's folder in the user's
 * profile is what keeps other accounts out; owner and mode bits carry no meaning there.
 */
export function linkFileProblem(stat: LinkFileStat, owner: LinkFileOwner): string | null {
  if (!stat.isFile) return 'is not a regular file';
  if (owner.platform === 'win32') return null;
  if (stat.uid !== owner.uid) return 'belongs to another account';
  if ((stat.mode & OTHERS_ACCESS) !== 0) return 'can be read or changed by other accounts';
  return null;
}
