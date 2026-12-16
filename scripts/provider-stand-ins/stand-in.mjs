// Creates the provider stand-ins tests and live suites run instead of the user's Claude Code and Codex:
// a small executable that runs the fake program on a list of recordings, plus the folder it keeps its
// state, session files and Codex home in. Nothing here ever reaches a real provider.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadClaudeTape } from './claude/tape.mjs';
import { loadCodexTape } from './codex/tape.mjs';
import { StandInError } from './errors.mjs';
import { writeStateFile } from './state-file.mjs';

export { standInTitle } from './naming.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, 'claude', 'fake-claude.mjs');
const FAKE_CODEX = path.join(HERE, 'codex', 'fake-codex.mjs');

const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

function writeExecutable(file, env, script, stateFile) {
  const assignments = Object.entries(env).map(([k, v]) => `${k}=${quote(v)}`).join(' ');
  const body = `#!/bin/sh\n${assignments} exec ${quote(process.execPath)} ${quote(script)} --stand-in-state ${quote(stateFile)} "$@"\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o755 });
}

function standInDir(dir) {
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-stand-in-')));
}

/** Ids of the processes running from `dir`: a stand-in's programs, started through its executable. */
export function standInProcesses(dir) {
  try {
    return execFileSync('pgrep', ['-f', dir], { encoding: 'utf8' }).trim().split('\n').map(Number);
  } catch (err) {
    if (err.status === 1) return [];
    throw err;
  }
}

function handle({ dir, ownsDir, executable, stateFile, extra }) {
  return {
    dir,
    executable,
    ...extra,
    /** Lets the oldest naming reply held by `holdName` go on; a later naming run is held again. */
    releaseName: () => {
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      writeStateFile(stateFile, { ...state, namesReleased: (state.namesReleased ?? 0) + 1 });
    },
    /** What the stand-in has replayed so far: { tapes, position, diverged, log }. */
    state: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')),
    close() {
      if (!ownsDir) return;
      // A process still running would write its state into the folder as it is removed.
      const running = standInProcesses(dir);
      if (running.length > 0) {
        throw new StandInError(`a stand-in process (pid ${running.join(', ')}) still runs: wait until what started it has stopped it, then close the stand-in`);
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function checkTapes(tapes, load) {
  if (!Array.isArray(tapes) || tapes.length === 0) throw new StandInError('a stand-in needs at least one recording');
  for (const tape of tapes) {
    const loaded = load(tape);
    if (loaded.referenceOnly) throw new StandInError(`Claude recording "${loaded.name}" cannot be replayed: ${loaded.referenceOnly}`);
  }
}

/**
 * A fake `claude` for the Agent SDK's pathToClaudeCodeExecutable. `tapes` are recording names in
 * claude/tapes (or paths), replayed in order: each provider process the host starts takes the next
 * recorded process. Session files go to `configDir`, which the executable sets as CLAUDE_CONFIG_DIR;
 * point the host's own CLAUDE_CONFIG_DIR there too before it calls getSessionMessages or forkSession.
 * With `exposeMcpConfig` the log's init entry also keeps `mcpServersWithEnv`, the servers exactly as the host
 * configured them (real environment values, session token included), so a test can start the chat's own tool server.
 * A naming run (`claude -p`) uses no recording; with `holdName` its reply waits until `releaseName()`,
 * and with `nameToolCall` it uses a tool before it answers.
 */
export function createClaudeStandIn({ tapes, dir, name = 'claude', exposeMcpConfig = false, holdName = false, nameToolCall = false }) {
  checkTapes(tapes, (t) => loadClaudeTape(t));
  const root = standInDir(dir);
  const configDir = path.join(root, `${name}-config`);
  const stateFile = path.join(root, `${name}-state.json`);
  const executable = path.join(root, 'bin', name);
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ tapes, position: { segment: 0 }, ids: {}, diverged: null, log: [], holdName, nameToolCall, ...(exposeMcpConfig ? { exposeMcpConfig: true } : {}) }, null, 2));
  writeExecutable(executable, { CLAUDE_CONFIG_DIR: configDir }, FAKE_CLAUDE, stateFile);
  return handle({ dir: root, ownsDir: !dir, executable, stateFile, extra: { configDir } });
}

/**
 * A fake `codex` whose `app-server` subcommand replays `tapes` (names in codex/tapes, or paths) in
 * order, one recording per app-server process. CODEX_HOME is set to a folder inside the stand-in.
 * `userMcpServers` are the names `config/read` reports as the user's own MCP servers. With `holdReply`
 * the first reply waits before its first part until `release()`, so a scenario can act while it runs. With
 * `exposeMcpConfig` the log's thread entries also keep `mcpServersWithEnv`, the servers exactly as the host
 * configured them (real environment values, session token included), so a test can start the chat's own tool server.
 * A naming run (an app-server under the naming permission profile) uses no recording; with `holdName`
 * its reply waits until `releaseName()`, and with `nameToolCall` the model makes a call before it answers.
 */
export function createCodexStandIn({ tapes, dir, name = 'codex', userMcpServers = [], holdReply = false, exposeMcpConfig = false, holdName = false, nameToolCall = false }) {
  checkTapes(tapes, (t) => loadCodexTape(t));
  const root = standInDir(dir);
  const codexHome = path.join(root, `${name}-home`);
  const stateFile = path.join(root, `${name}-state.json`);
  const executable = path.join(root, 'bin', name);
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ tapes, userMcpServers, hold: holdReply ? 'reply' : null, holdName, nameToolCall, position: { tape: 0 }, diverged: null, log: [], ...(exposeMcpConfig ? { exposeMcpConfig: true } : {}) }, null, 2));
  writeExecutable(executable, { CODEX_HOME: codexHome }, FAKE_CODEX, stateFile);
  const release = () => writeStateFile(stateFile, { ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), hold: null });
  return handle({ dir: root, ownsDir: !dir, executable, stateFile, extra: { codexHome, release } });
}
