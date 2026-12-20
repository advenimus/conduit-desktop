// The Claude conversations of the 1.0 launch film, written as constructed stand-in recordings in film mode
// (header liveTools: true, see scripts/provider-stand-ins/claude/live-tools.mjs). Every message is built
// from a message of the chat-modes recording, so its shape is the recorded one; only the words, the tool
// calls and the pacing are the film's. Tool results come from the host's real MCP server at run time.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.resolve(HERE, '../../provider-stand-ins/claude/tapes/chat-modes.jsonl');
const MODEL = 'claude-opus-5-5';
const SESSION = '00000000-0000-4000-8000-000000000001';

function templates() {
  const lines = fs.readFileSync(TEMPLATE, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const sdk = lines.filter((l) => l.kind === 'sdk').map((l) => l.data);
  const ev = (pred) => structuredClone(sdk.find(pred));
  return {
    header: structuredClone(lines[0].data),
    init: ev((d) => d.type === 'system' && d.subtype === 'init'),
    status: ev((d) => d.type === 'system' && d.subtype === 'status'),
    messageStart: ev((d) => d.type === 'stream_event' && d.event.type === 'message_start'),
    toolStart: ev((d) => d.type === 'stream_event' && d.event.type === 'content_block_start' && d.event.content_block.type === 'tool_use'),
    jsonDelta: ev((d) => d.type === 'stream_event' && d.event.delta?.type === 'input_json_delta'),
    toolAssistant: ev((d) => d.type === 'assistant' && d.message.content[0].type === 'tool_use'),
    blockStop: ev((d) => d.type === 'stream_event' && d.event.type === 'content_block_stop'),
    toolDelta: ev((d) => d.type === 'stream_event' && d.event.type === 'message_delta' && d.event.delta.stop_reason === 'tool_use'),
    endDelta: ev((d) => d.type === 'stream_event' && d.event.type === 'message_delta' && d.event.delta.stop_reason === 'end_turn'),
    messageStop: ev((d) => d.type === 'stream_event' && d.event.type === 'message_stop'),
    toolResult: ev((d) => d.type === 'user'),
    textStart: ev((d) => d.type === 'stream_event' && d.event.type === 'content_block_start' && d.event.content_block.type === 'text'),
    textDelta: ev((d) => d.type === 'stream_event' && d.event.delta?.type === 'text_delta'),
    textAssistant: ev((d) => d.type === 'assistant' && d.message.content[0].type === 'text'),
    result: ev((d) => d.type === 'result'),
  };
}

/** Splits text into the small pieces a model streams: one to three words each. */
function chunks(text) {
  const words = text.match(/\S+\s*|\s+/g) ?? [];
  const out = [];
  for (let i = 0; i < words.length; ) {
    const n = 1 + ((i * 7) % 3);
    out.push(words.slice(i, i + n).join(''));
    i += n;
  }
  return out;
}

/**
 * A tape builder. `turn(messages)` adds one user turn whose agent side is `messages`: each message is a
 * list of parts, `{ text }` or `{ tool, input, capture }`, with `think` (ms before it starts).
 */
function tapeBuilder(scenario, note) {
  const t = templates();
  let n = 100;
  let callN = 0;
  let msgN = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const steps = [];
  const push = (data, pause = 0, extra = {}) => steps.push({ ms: steps.length, kind: 'sdk', ...(pause ? { pause } : {}), ...extra, data });
  const withIds = (d, msgId) => {
    d.session_id = SESSION;
    d.uuid = uuid();
    if ('api_message_id' in d) d.api_message_id = msgId;
    return d;
  };
  const header = { ...t.header, scenario, note, model: MODEL, constructed: true, liveTools: true };

  function message(parts, think) {
    const msgId = `msg_film_${String(++msgN).padStart(4, '0')}`;
    const start = withIds(structuredClone(t.messageStart), msgId);
    start.event.message.id = msgId;
    start.event.message.model = MODEL;
    push(start, think);
    const tools = [];
    parts.forEach((part, index) => {
      if (part.text !== undefined) {
        const bs = withIds(structuredClone(t.textStart), msgId);
        bs.event.index = index;
        push(bs);
        for (const piece of chunks(part.text)) {
          const d = withIds(structuredClone(t.textDelta), msgId);
          d.event.index = index;
          d.event.delta.text = piece;
          push(d, piece.includes('\n') ? 90 : 38 + ((piece.length * 13) % 40));
        }
        const a = withIds(structuredClone(t.textAssistant), msgId);
        a.message.id = msgId;
        a.message.model = MODEL;
        a.message.content = [{ type: 'text', text: part.text }];
        a.request_id = `req_film_${msgN}`;
        push(a);
        const stop = withIds(structuredClone(t.blockStop), msgId);
        stop.event.index = index;
        push(stop);
        return;
      }
      const id = `toolu_film_${String(++callN).padStart(4, '0')}`;
      const name = `mcp__conduit_probe__${part.tool}`;
      const bs = withIds(structuredClone(t.toolStart), msgId);
      bs.event.index = index;
      bs.event.content_block.id = id;
      bs.event.content_block.name = name;
      push(bs, 250);
      const d = withIds(structuredClone(t.jsonDelta), msgId);
      d.event.index = index;
      d.event.delta.partial_json = JSON.stringify(part.input);
      push(d, 300);
      const a = withIds(structuredClone(t.toolAssistant), msgId);
      a.message.id = msgId;
      a.message.model = MODEL;
      a.message.content = [{ type: 'tool_use', id, name, input: part.input, caller: { type: 'direct' } }];
      a.request_id = `req_film_${msgN}`;
      a.wire_tool_inputs = { [id]: part.input };
      a.tool_use_meta = [{ id, display_name: part.tool, server_display_name: 'conduit', tool_name: part.tool }];
      push(a);
      const stop = withIds(structuredClone(t.blockStop), msgId);
      stop.event.index = index;
      push(stop);
      tools.push({ id, name, part });
    });
    for (const { id, name, part } of tools) {
      steps.push({ ms: steps.length, kind: 'canUseTool', data: { mode: 'constructed', toolName: name, input: part.input, toolUseID: id, requestId: uuid(), policy: 'allow' } });
      steps.push({ ms: steps.length, kind: 'canUseToolAnswer', data: { by: 'user', behavior: 'allow', updatedInput: part.input } });
    }
    push(withIds(structuredClone(tools.length ? t.toolDelta : t.endDelta), msgId));
    push(withIds(structuredClone(t.messageStop), msgId));
    for (const { id, part } of tools) {
      const r = withIds(structuredClone(t.toolResult));
      r.message.content = [{ tool_use_id: id, type: 'tool_result', content: [{ type: 'text', text: 'filled at run time' }] }];
      r.tool_use_result = [{ type: 'text', text: 'filled at run time' }];
      r.tool_result_meta = [{ id, permission_decision: { decision: 'accept', source: 'user_temporary' } }];
      push(r, 0, part.capture ? { live: { capture: part.capture } } : {});
      push(withIds(structuredClone(t.status)), 150);
    }
  }

  return {
    turn(messages) {
      push(withIds(structuredClone(t.init)));
      push(withIds(structuredClone(t.status)));
      for (const m of messages) message(m.parts, m.think ?? 1200);
      const last = messages.at(-1).parts.filter((p) => p.text !== undefined).at(-1)?.text ?? '';
      const r = withIds(structuredClone(t.result));
      r.result = last;
      r.num_turns = messages.length;
      push(r, 200);
    },
    write(file) {
      const lines = [{ kind: 'header', data: header }, ...steps];
      fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
      return file;
    },
  };
}

export const MAIN_PROMPT = 'Disk is almost full on web-01. Find out why and clear old logs.';
export const RUNBOOK_PROMPT = 'Write a short runbook for renewing the TLS cert on lb-01.';
export const PATCH_PROMPT = 'Which Production servers still need the December security patches?';

const DIAGNOSE = [
  'df -h /',
  'sudo du -sh /var/log/* | sort -rh | head -4',
  'ls -lh /var/log/app | tail -4',
].join('\n');

const CLEAN = [
  "sudo find /var/log/app -name 'app.log-*.gz' -mtime +14 -delete -print | wc -l",
  'sudo journalctl --vacuum-time=14d',
  'df -h /',
].join('\n');

const SUMMARY = [
  'Done. **Freed 18 GB on web-01.** The root disk is now at 64% (21 GB free).',
  '',
  '- Deleted 162 rotated app logs older than 14 days (17.1 GB)',
  '- Trimmed the systemd journal to the last 14 days (0.9 GB)',
  '- Kept the live `app.log` and the last two weeks of history',
  '',
  'This will come back: logrotate compresses the app log every day but never deletes old ones. Want me to add `maxage 14` to `/etc/logrotate.d/app`?',
].join('\n');

/** The story: Alex asks, the agent opens web-01, looks, and cleans up, asking before each step (Ask mode). */
function mainTape(file) {
  const t = tapeBuilder('film-disk-cleanup', 'Constructed for the 1.0 launch film from chat-modes message shapes: a disk cleanup on web-01 in Ask mode, three allowed calls run on the host\'s real MCP server.');
  t.turn([
    { think: 1400, parts: [{ text: "I'll open web-01 and check what's filling the disk." }, { tool: 'connection_open_entry', input: { entry_id: '{{web01}}' }, capture: { session: 'id' } }] },
    { think: 1100, parts: [{ text: "Connected. I'll check the disk and the biggest log folders." }, { tool: 'terminal_execute', input: { connection_id: '{{session}}', command: DIAGNOSE } }] },
    {
      think: 1600,
      parts: [
        { text: 'Found it. The root disk is **96% full** (2.9 GB left), and `/var/log/app` holds **18 GB**: daily compressed app logs going back six months.\n\nI\'ll delete the rotated logs older than 14 days and trim the systemd journal to 14 days. The live log stays.' },
        { tool: 'terminal_execute', input: { connection_id: '{{session}}', command: CLEAN } },
      ],
    },
    { think: 1300, parts: [{ text: SUMMARY }] },
  ]);
  return t.write(file);
}

const RUNBOOK = [
  'Here is a runbook for the certificate on lb-01:',
  '',
  '1. Check the current expiry: `openssl x509 -enddate -noout -in /etc/ssl/acme/lb.crt`',
  '2. Renew it: `sudo certbot renew --cert-name lb.acme.example`',
  '3. Test the config: `sudo nginx -t`',
  '4. Reload without dropping connections: `sudo systemctl reload nginx`',
  '5. Confirm the new date from outside: `echo | openssl s_client -connect lb.acme.example:443 2>/dev/null | openssl x509 -noout -enddate`',
  '',
  'Want me to add this to the Runbook document in the vault?',
].join('\n');

function runbookTape(file) {
  const t = tapeBuilder('film-runbook', 'Constructed for the 1.0 launch film: a finished chat with a text answer.');
  t.turn([{ think: 900, parts: [{ text: RUNBOOK }] }]);
  return t.write(file);
}

/** A chat that keeps working for the whole shoot: it lists the servers, then thinks for a long time. */
function patchTape(file) {
  const t = tapeBuilder('film-patches', 'Constructed for the 1.0 launch film: a chat still working while the film is shot.');
  t.turn([
    { think: 900, parts: [{ text: "I'll list the Production servers, then check each one's pending updates." }, { tool: 'entry_list', input: {} }] },
    { think: 60 * 60_000, parts: [{ text: 'Checking each server.' }] },
  ]);
  return t.write(file);
}

/** Writes the film's tapes into `dir`; returns their paths, in the order the chats start. */
export function writeFilmTapes(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return {
    runbook: runbookTape(path.join(dir, 'film-runbook.jsonl')),
    patches: patchTape(path.join(dir, 'film-patches.jsonl')),
    main: mainTape(path.join(dir, 'film-disk-cleanup.jsonl')),
  };
}
