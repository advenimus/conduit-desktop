// A stand-in's state is changed by several processes at once: the test or live suite (letting a held
// reply go), a chat's program and a naming run. So nobody rewrites it: each change is one line appended
// in one write, which the file system places whole after every earlier one, and the state is the first
// line with every later change applied in order. A change made between another process's read and its
// next change can then never be lost.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

export function createStateFile(file, initial) {
  fs.writeFileSync(file, `${JSON.stringify(initial)}\n`);
}

export function appendChange(file, change) {
  fs.appendFileSync(file, `${JSON.stringify(change)}\n`);
}

function changeLines(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  // Only lines that end in a newline are whole: the text after the last one is a change still being written.
  lines.pop();
  return lines.map((line) => JSON.parse(line));
}

const TAKEN = {
  tape: (s) => {
    s.position.tape += 1;
  },
  segment: (s) => {
    s.position.segment += 1;
  },
  name: (s) => {
    s.namesHeld = (s.namesHeld ?? 0) + 1;
  },
};

const RELEASED = {
  name: (s) => {
    s.namesReleased = (s.namesReleased ?? 0) + 1;
  },
  reply: (s) => {
    s.hold = null;
  },
};

function apply(state, change) {
  if (change.log) state.log.push(change.log);
  if (change.diverged) state.diverged ??= change.diverged;
  if (change.ids) state.ids = { ...state.ids, ...change.ids };
  if (change.take) TAKEN[change.take](state);
  if (change.release) RELEASED[change.release](state);
}

export function readStateFile(file) {
  const [state, ...changes] = changeLines(file);
  for (const change of changes) apply(state, change);
  return state;
}

/**
 * Takes the next of `what` (a recorded process, or a place in the line of held naming replies) and
 * returns its 0-based index: the takes before this one, in the order they were appended.
 */
export function takeNext(file, what) {
  const by = randomUUID();
  appendChange(file, { take: what, by });
  const takes = changeLines(file).filter((c) => c.take === what);
  return takes.findIndex((c) => c.by === by);
}
