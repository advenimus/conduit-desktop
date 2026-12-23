// Reads a recorded `codex app-server` exchange: a header line, then { t, dir: 'out' | 'in' | 'exit', msg }.
// `out` is client to app-server, `in` is app-server to client, `exit` is how the process ended.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedVersions, StandInError } from '../errors.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CODEX_TAPES_DIR = path.join(HERE, 'tapes');
const DIRS = new Set(['out', 'in', 'exit']);

export function codexTapePath(nameOrPath) {
  return nameOrPath.includes('/') ? nameOrPath : path.join(CODEX_TAPES_DIR, `${nameOrPath}.jsonl`);
}

export function listCodexTapes() {
  return fs.readdirSync(CODEX_TAPES_DIR).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -'.jsonl'.length)).sort();
}

/** Loads a tape and checks its version stamp and line shapes. Throws a StandInError on any mismatch. */
export function loadCodexTape(nameOrPath, { versions = pinnedVersions().codex } = {}) {
  const file = codexTapePath(nameOrPath);
  const name = path.basename(file, '.jsonl');
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '');
  const records = lines.map((line, i) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new StandInError(`Codex recording "${name}" line ${i + 1} is not JSON`);
    }
  });
  const [header, ...steps] = records;
  if (typeof header?.codex !== 'string') throw new StandInError(`Codex recording "${name}" has no header line with the Codex version`);
  if (header.codex !== versions.codexVersion) {
    throw new StandInError(
      `Codex recording "${name}" was made with ${header.codex}, but the stand-ins are pinned to ${versions.codexVersion}. ` +
        'Re-record it (docs/PROVIDER_STAND_INS.md).',
    );
  }
  steps.forEach((step, i) => {
    if (!DIRS.has(step.dir)) throw new StandInError(`Codex recording "${name}" line ${i + 2} has an unknown direction "${step.dir}"`);
    if (step.dir !== 'exit' && (typeof step.msg !== 'object' || step.msg === null)) {
      throw new StandInError(`Codex recording "${name}" line ${i + 2} has no JSON-RPC message`);
    }
  });
  return { name, file, header, steps, referenceOnly: null, constructed: header.constructed === true };
}

const CONFIG_READ_DECOY = path.join(HERE, 'config-read-decoy.json');

/**
 * The answer to `config/read`: Codex 0.173's real answer from a decoy Codex home with an empty
 * config, plus one made-up stdio entry per name in `userMcpServers`. Conduit reads only the names.
 */
export function configReadAnswer(userMcpServers, { versions = pinnedVersions().codex } = {}) {
  const decoy = JSON.parse(fs.readFileSync(CONFIG_READ_DECOY, 'utf8'));
  if (decoy.header?.codex !== versions.codexVersion) {
    throw new StandInError(
      `The config/read decoy was made with ${decoy.header?.codex}, but the stand-ins are pinned to ${versions.codexVersion}. ` +
        'Re-record it (docs/PROVIDER_STAND_INS.md).',
    );
  }
  const servers = Object.fromEntries(userMcpServers.map((name) => [name, { command: 'decoy-mcp-server', args: [], enabled: true }]));
  return { ...decoy.result, config: { ...decoy.result.config, mcp_servers: servers } };
}

const MODEL_LIST_DECOY = path.join(HERE, 'model-list-decoy.json');

/**
 * The answer to `model/list`: constructed in the shape of Codex's generated app-server types, naming
 * the tested catalog's models. No recording holds a real one: a real answer may come from OpenAI.
 */
export function modelListAnswer({ versions = pinnedVersions().codex } = {}) {
  const decoy = JSON.parse(fs.readFileSync(MODEL_LIST_DECOY, 'utf8'));
  if (decoy.header?.codex !== versions.codexVersion) {
    throw new StandInError(
      `The model/list decoy was made for ${decoy.header?.codex}, but the stand-ins are pinned to ${versions.codexVersion}. ` +
        'Make it again (docs/PROVIDER_STAND_INS.md).',
    );
  }
  return decoy.result;
}
