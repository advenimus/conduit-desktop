// Reads a recorded Claude stream (one JSON object per line: a header, then { ms, kind, data }) and
// splits it into the provider processes and turns the stand-in replays.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedVersions, StandInError } from '../errors.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CLAUDE_TAPES_DIR = path.join(HERE, 'tapes');

/**
 * Steps the stand-in acts on. `hostQuits` is where a constructed recording has the host quit while a
 * call waits: the process stops with the host, as at a `kill`, and that is no divergence. `push` is a
 * message the host sent while a turn ran; `interrupt` and `cancel` are the host's requests to stop the
 * turn and to take such a message back, each with the answer Claude Code gave.
 */
const REPLAYED = new Set(['sdk', 'canUseTool', 'canUseToolAnswer', 'hook', 'hookAnswer', 'push', 'interrupt', 'interruptAnswer', 'cancel', 'cancelAnswer', 'kill', 'hostQuits']);
/** Notes the recording script wrote; kept for people reading the tape, never replayed. */
const NOTES = new Set(['process', 'closeInputAfterWait', 'tick', 'state', 'run', 'summary', 'accountInfo', 'done', 'thrown']);

/**
 * Recordings kept to show a provider rule, not to replay: they depend on the defer hook (which Conduit
 * does not build on) or start in the middle of a session recorded elsewhere.
 */
export const REFERENCE_ONLY = {
  'defer-and-resume': 'it shows the defer hook, which Conduit does not build on',
  'defer-resume-with-message': 'it shows the defer hook, which Conduit does not build on',
  'defer-resume-input-closed': 'it shows the defer hook, which Conduit does not build on',
  'resume-session-at-in-place': 'it resumes a session recorded in another run, to show why resumeSessionAt without a fork is not used',
};

/**
 * Recordings made with a later Claude Code than the pinned one: what they show was recorded once the
 * recorder's own had moved on. They join the others when everything is recorded again.
 */
export const RECORDED_LATER = {
  'waiting-read-mid-reply': '2.1.358',
  'waiting-runs-after-reply': '2.1.358',
  'stop-with-waiting': '2.1.358',
  'killed-with-waiting': '2.1.358',
  'stop-then-replies': '2.1.358',
  'restart-with-waiting': '2.1.358',
};

export function claudeTapePath(nameOrPath) {
  return nameOrPath.includes('/') ? nameOrPath : path.join(CLAUDE_TAPES_DIR, `${nameOrPath}.jsonl`);
}

export function listClaudeTapes() {
  return fs.readdirSync(CLAUDE_TAPES_DIR).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -'.jsonl'.length)).sort();
}

/** Loads a tape and checks its version stamp and line kinds. Throws a StandInError on any mismatch. */
export function loadClaudeTape(nameOrPath, { versions = pinnedVersions().claude } = {}) {
  const file = claudeTapePath(nameOrPath);
  const name = path.basename(file, '.jsonl');
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '');
  const records = lines.map((line, i) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new StandInError(`Claude recording "${name}" line ${i + 1} is not JSON`);
    }
  });
  const [first, ...steps] = records;
  if (first?.kind !== 'header') throw new StandInError(`Claude recording "${name}" has no header line`);
  const header = first.data;
  const claudeCodeVersion = RECORDED_LATER[name] ?? versions.claudeCodeVersion;
  if (header.claudeCodeVersion !== claudeCodeVersion || header.agentSdkVersion !== versions.agentSdkVersion) {
    throw new StandInError(
      `Claude recording "${name}" was made with Claude Code ${header.claudeCodeVersion} and Agent SDK ${header.agentSdkVersion}, ` +
        `but the stand-ins are pinned to Claude Code ${claudeCodeVersion} and Agent SDK ${versions.agentSdkVersion}. ` +
        'Re-record it (docs/PROVIDER_STAND_INS.md).',
    );
  }
  steps.forEach((step, i) => {
    if (!REPLAYED.has(step.kind) && !NOTES.has(step.kind)) {
      throw new StandInError(`Claude recording "${name}" line ${i + 2} has an unknown kind "${step.kind}"`);
    }
    if (step.kind === 'sdk' && typeof step.data?.type !== 'string') {
      throw new StandInError(`Claude recording "${name}" line ${i + 2} is an SDK message with no type`);
    }
  });
  return { name, file, header, steps, referenceOnly: REFERENCE_ONLY[name] ?? null, constructed: header.constructed === true };
}

const isResult = (step) => step.kind === 'sdk' && step.data.type === 'result';
const isTail = (step) => step.kind === 'sdk' && step.data.type === 'command_lifecycle' && (step.data.state === 'completed' || step.data.state === 'cancelled');

/**
 * One provider process per segment: a new segment starts at a `process` note, where the recording
 * script's sub-run label changes, and after a `kill` or `hostQuits`. Each segment's turns end at a result (or at a
 * kill); every turn starts with a message from the host. Segments with no turns are dropped.
 */
export function segmentTape(tape) {
  const raw = [];
  let current = [];
  let lastLabel;
  const close = () => {
    raw.push(current);
    current = [];
  };
  for (const step of tape.steps) {
    if (step.kind === 'process') {
      close();
      continue;
    }
    const label = step.kind === 'sdk' ? step.data.label : undefined;
    if (label !== undefined) {
      if (lastLabel !== undefined && label !== lastLabel) close();
      lastLabel = label;
    }
    if (REPLAYED.has(step.kind)) current.push(step);
    if (step.kind === 'kill' || step.kind === 'hostQuits') close();
  }
  close();
  return raw.map(toTurns).filter((turns) => turns.length > 0).map((turns) => ({ turns, sessionPlaceholder: sessionOf(turns) }));
}

function toTurns(steps) {
  const turns = [];
  let turn = [];
  let afterResult = false;
  for (const step of steps) {
    if (afterResult && isTail(step)) {
      turns.at(-1).push(step);
      continue;
    }
    afterResult = false;
    turn.push(step);
    if (isResult(step)) {
      turns.push(turn);
      turn = [];
      afterResult = true;
    }
  }
  if (turn.length > 0) turns.push(turn);
  return turns;
}

function sessionOf(turns) {
  for (const turn of turns) for (const step of turn) if (step.kind === 'sdk' && typeof step.data.session_id === 'string') return step.data.session_id;
  return null;
}
