// Session files where Claude Code keeps them (<config dir>/projects/<folder>/<session id>.jsonl), so the
// Agent SDK's own readers (getSessionMessages, forkSession) work on a stand-in chat.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_FOLDER_NAME = 200;

/** The folder name Claude Code uses for a working folder: every character that is not a letter or digit becomes '-'. */
export function projectFolderName(cwd) {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  if (name.length > MAX_FOLDER_NAME) throw new Error(`the stand-in supports working folders up to ${MAX_FOLDER_NAME} characters`);
  return name;
}

export function findSessionFile(configDir, sessionId) {
  const projects = path.join(configDir, 'projects');
  if (!fs.existsSync(projects)) return null;
  for (const folder of fs.readdirSync(projects)) {
    const file = path.join(projects, folder, `${sessionId}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function readEntries(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
}

const isMessage = (e) => (e.type === 'user' || e.type === 'assistant' || e.type === 'attachment') && typeof e.uuid === 'string';

/** The message chain that ends at `leafUuid` (or at the last message), oldest first. Titles and other notes are not on it. */
export function readChain(file, leafUuid = null) {
  const entries = readEntries(file).filter(isMessage);
  const byUuid = new Map(entries.map((e) => [e.uuid, e]));
  let at = leafUuid === null ? entries.at(-1) : byUuid.get(leafUuid);
  const chain = [];
  while (at) {
    chain.unshift(at);
    at = at.parentUuid ? byUuid.get(at.parentUuid) : undefined;
  }
  return chain;
}

/** Appends entries to one session's file and keeps the parent chain. */
export class Transcript {
  constructor({ file, sessionId, cwd, version, leafUuid = null }) {
    this.file = file;
    this.sessionId = sessionId;
    this.cwd = cwd;
    this.version = version;
    this.leafUuid = leafUuid;
  }

  static create({ configDir, sessionId, cwd, version }) {
    const dir = path.join(configDir, 'projects', projectFolderName(cwd));
    fs.mkdirSync(dir, { recursive: true });
    return new Transcript({ file: path.join(dir, `${sessionId}.jsonl`), sessionId, cwd, version });
  }

  /** Resumes `file`; with `fork`, copies the chain into a new session with new message ids. */
  static resume({ configDir, file, sessionId, cwd, version, atUuid = null, fork = false }) {
    const chain = readChain(file, atUuid);
    if (atUuid !== null && chain.length === 0) throw new Error(`No message with id ${atUuid} in session ${path.basename(file, '.jsonl')}`);
    if (!fork) return new Transcript({ file, sessionId, cwd, version, leafUuid: chain.at(-1)?.uuid ?? null });
    const copy = Transcript.create({ configDir, sessionId, cwd, version });
    for (const entry of chain) copy.append({ ...entry, uuid: randomUUID() });
    return copy;
  }

  /** The last message on the chain is a prompt or a tool result nobody answered: the process died during that turn. */
  endsWithUnansweredPrompt() {
    if (this.leafUuid === null) return false;
    const leaf = readChain(this.file, this.leafUuid).at(-1);
    if (leaf?.type !== 'user') return false;
    const { content } = leaf.message ?? {};
    return typeof content === 'string' || (Array.isArray(content) && content.some((b) => b.type === 'tool_result'));
  }

  append(entry) {
    const line = {
      ...entry,
      parentUuid: this.leafUuid,
      isSidechain: false,
      userType: 'external',
      cwd: this.cwd,
      sessionId: this.sessionId,
      version: this.version,
      timestamp: entry.timestamp ?? new Date().toISOString(),
    };
    fs.appendFileSync(this.file, `${JSON.stringify(line)}\n`);
    this.leafUuid = line.uuid;
  }
}
