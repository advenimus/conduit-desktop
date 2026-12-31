// The shape of every recorded message: for each message kind, the field names it carries (merged over
// every recording). shapes.json holds the reviewed copy; a re-recording whose shapes differ fails the
// stand-in tests and lists what changed. Run `node scripts/provider-stand-ins/shapes.mjs --write` after
// reviewing a re-recording to accept its shapes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listClaudeTapes, loadClaudeTape } from './claude/tape.mjs';
import { listCodexTapes, loadCodexTape } from './codex/tape.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SHAPES_FILE = path.join(HERE, 'shapes.json');
const RECORDER_FIELDS = new Set(['label']);
const CLAUDE_STEPS = new Set(['canUseTool', 'canUseToolAnswer', 'hook', 'push', 'interrupt', 'interruptAnswer', 'cancel', 'cancelAnswer', 'kill']);

function addKeys(shapes, kind, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const keys = (shapes[kind] ??= new Set());
  for (const k of Object.keys(value)) if (!RECORDER_FIELDS.has(k)) keys.add(k);
}

function claudeShapes(shapes) {
  for (const name of listClaudeTapes()) {
    for (const step of loadClaudeTape(name).steps) {
      if (step.kind !== 'sdk') {
        if (CLAUDE_STEPS.has(step.kind)) addKeys(shapes, `claude ${step.kind}`, step.data);
        continue;
      }
      const msg = step.data;
      const kind = `claude ${msg.type}${msg.subtype ? `/${msg.subtype}` : ''}`;
      addKeys(shapes, kind, msg);
      if (msg.type === 'stream_event') {
        addKeys(shapes, `claude stream_event ${msg.event.type}`, msg.event);
        if (msg.event.delta) addKeys(shapes, `claude stream_event delta ${msg.event.delta.type ?? msg.event.type}`, msg.event.delta);
      }
      if ((msg.type === 'assistant' || msg.type === 'user') && msg.message) {
        addKeys(shapes, `claude ${msg.type} message`, msg.message);
        for (const block of Array.isArray(msg.message.content) ? msg.message.content : []) addKeys(shapes, `claude ${msg.type} block ${block.type}`, block);
      }
    }
  }
}

function codexShapes(shapes) {
  for (const name of listCodexTapes()) {
    const methods = new Map();
    for (const step of loadCodexTape(name).steps) {
      if (step.dir === 'exit') continue;
      const msg = step.msg;
      if (msg.method !== undefined) {
        if (msg.id !== undefined) methods.set(`${step.dir}:${msg.id}`, msg.method);
        const role = msg.id === undefined ? 'notification' : 'request';
        shapes[`codex ${step.dir} ${role} ${msg.method}`] ??= new Set();
        addKeys(shapes, `codex ${step.dir} ${role} ${msg.method}`, msg.params);
        for (const key of ['item', 'turn', 'thread']) addKeys(shapes, `codex ${key}${msg.params?.[key]?.type ? ` ${msg.params[key].type}` : ''}`, msg.params?.[key]);
      } else {
        const asked = methods.get(`${step.dir === 'in' ? 'out' : 'in'}:${msg.id}`) ?? 'unknown';
        addKeys(shapes, `codex ${step.dir} ${msg.error ? 'error' : 'result'} ${asked}`, msg.error ?? msg.result);
      }
    }
  }
}

/** The shapes of every recording now in claude/tapes and codex/tapes. */
export function computeShapes() {
  const shapes = {};
  claudeShapes(shapes);
  codexShapes(shapes);
  return Object.fromEntries(Object.keys(shapes).sort().map((k) => [k, [...shapes[k]].sort()]));
}

export function readShapes() {
  return JSON.parse(fs.readFileSync(SHAPES_FILE, 'utf8'));
}

/** Every difference between two shape sets, as lines a person can read. */
export function diffShapes(reviewed, current) {
  const lines = [];
  for (const kind of new Set([...Object.keys(reviewed), ...Object.keys(current)])) {
    const was = new Set(reviewed[kind] ?? []);
    const now = new Set(current[kind] ?? []);
    if (!reviewed[kind]) lines.push(`new message kind: ${kind}`);
    else if (!current[kind]) lines.push(`message kind gone: ${kind}`);
    else {
      for (const k of now) if (!was.has(k)) lines.push(`${kind}: new field ${k}`);
      for (const k of was) if (!now.has(k)) lines.push(`${kind}: field gone ${k}`);
    }
  }
  return lines.sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const current = computeShapes();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(SHAPES_FILE, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`wrote ${Object.keys(current).length} message kinds to ${path.relative(process.cwd(), SHAPES_FILE)}`);
  } else {
    const diff = diffShapes(readShapes(), current);
    console.log(diff.length === 0 ? 'the recordings match the reviewed shapes' : diff.join('\n'));
    process.exit(diff.length === 0 ? 0 : 1);
  }
}
