// Turns a recorded message into the one a live process sends: placeholder ids become live ids (the same
// placeholder always maps to the same id across the stand-in's processes), the recording's working folder
// becomes the process's, and the recorded MCP server name becomes the host's.

import { randomUUID } from 'node:crypto';

const PLACEHOLDER = /^00000000-0000-4000-8000-\d{12}$/;

export function isPlaceholder(value) {
  return typeof value === 'string' && PLACEHOLDER.test(value);
}

function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

/** `ids` is the stand-in's saved placeholder-to-live map; new placeholders get a fresh id. */
export function materializer({ ids, cwd, serverRename }) {
  const rename = (s) => {
    if (!serverRename) return s;
    const { from, to } = serverRename;
    if (s === from) return to;
    return s.includes(`mcp__${from}__`) ? s.replaceAll(`mcp__${from}__`, `mcp__${to}__`) : s;
  };
  const liveId = (s) => {
    ids[s] ??= randomUUID();
    return ids[s];
  };
  return (data) => {
    const rest = { ...data };
    delete rest.label;
    const out = mapStrings(rest, (s) => (isPlaceholder(s) ? liveId(s) : rename(s)));
    if (out.type === 'system' && out.subtype === 'init') {
      out.cwd = cwd;
      if ('original_cwd' in out) out.original_cwd = cwd;
    }
    return out;
  };
}

/** Replaces every occurrence of `from` with `to` in the strings of a message. */
export function replaceText(value, from, to) {
  return mapStrings(value, (s) => s.replaceAll(from, to));
}
