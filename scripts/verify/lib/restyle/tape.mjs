// The conversation of the chat area, written as a recording for the Claude stand-in
// (docs/PROVIDER_STAND_INS.md). Every message is built from one of the chat-modes recording, so its shape
// is a recorded one; only the words and the calls are this suite's.

import fs from 'node:fs';
import path from 'node:path';
import { REPO } from '../run-context.mjs';

const TEMPLATE = path.join(REPO, 'scripts', 'provider-stand-ins', 'claude', 'tapes', 'chat-modes.jsonl');
const SESSION = '00000000-0000-4000-8000-000000000001';

function templates() {
  const lines = fs.readFileSync(TEMPLATE, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const sdk = lines.filter((l) => l.kind === 'sdk').map((l) => l.data);
  const like = (pred) => () => structuredClone(sdk.find(pred));
  const event = (type, pred = () => true) => like((d) => d.type === 'stream_event' && d.event.type === type && pred(d.event));
  return {
    header: lines[0].data,
    init: like((d) => d.type === 'system' && d.subtype === 'init'),
    status: like((d) => d.type === 'system' && d.subtype === 'status'),
    messageStart: event('message_start'),
    toolStart: event('content_block_start', (e) => e.content_block.type === 'tool_use'),
    textStart: event('content_block_start', (e) => e.content_block.type === 'text'),
    jsonDelta: event('content_block_delta', (e) => e.delta.type === 'input_json_delta'),
    textDelta: event('content_block_delta', (e) => e.delta.type === 'text_delta'),
    blockStop: event('content_block_stop'),
    toolDelta: event('message_delta', (e) => e.delta.stop_reason === 'tool_use'),
    endDelta: event('message_delta', (e) => e.delta.stop_reason === 'end_turn'),
    messageStop: event('message_stop'),
    toolAssistant: like((d) => d.type === 'assistant' && d.message.content[0].type === 'tool_use'),
    textAssistant: like((d) => d.type === 'assistant' && d.message.content[0].type === 'text'),
    toolResult: like((d) => d.type === 'user'),
    result: like((d) => d.type === 'result'),
  };
}

/**
 * Writes `turns` as a recording. A turn is a list of messages, a message a list of parts: `{ text }` or
 * `{ tool, input, answer }`, a call the user allows and what it gave back.
 */
export function writeTape(file, name, turns) {
  const t = templates();
  const counts = { uuid: 100, message: 0, call: 0 };
  const steps = [];
  const uuid = () => `00000000-0000-4000-8000-${String(++counts.uuid).padStart(12, '0')}`;
  const step = (kind, data) => steps.push({ ms: steps.length, kind, data });
  const say = (data, change = () => {}) => {
    data.session_id = SESSION;
    data.uuid = uuid();
    change(data);
    step('sdk', data);
  };

  const message = (parts) => {
    const id = `msg_restyle_${String(++counts.message).padStart(4, '0')}`;
    const ofMessage = (index, change = () => {}) => (d) => {
      if ('api_message_id' in d) d.api_message_id = id;
      d.event.index = index;
      change(d);
    };
    const whole = (content, change = () => {}) => (d) => {
      d.message.id = id;
      d.message.content = [content];
      d.request_id = `req_restyle_${counts.message}`;
      change(d);
    };
    say(t.messageStart(), (d) => (d.event.message.id = id));
    const calls = [];
    for (const [index, part] of parts.entries()) {
      if (part.text !== undefined) {
        say(t.textStart(), ofMessage(index));
        say(t.textDelta(), ofMessage(index, (d) => (d.event.delta.text = part.text)));
        say(t.textAssistant(), whole({ type: 'text', text: part.text }));
        say(t.blockStop(), ofMessage(index));
        continue;
      }
      const call = { id: `toolu_restyle_${String(++counts.call).padStart(4, '0')}`, name: `mcp__conduit_probe__${part.tool}`, part };
      say(t.toolStart(), ofMessage(index, (d) => Object.assign(d.event.content_block, { id: call.id, name: call.name })));
      say(t.jsonDelta(), ofMessage(index, (d) => (d.event.delta.partial_json = JSON.stringify(part.input))));
      say(t.toolAssistant(), whole({ type: 'tool_use', id: call.id, name: call.name, input: part.input, caller: { type: 'direct' } }, (d) => {
        d.wire_tool_inputs = { [call.id]: part.input };
        d.tool_use_meta = [{ id: call.id, display_name: part.tool, server_display_name: 'conduit', tool_name: part.tool }];
      }));
      say(t.blockStop(), ofMessage(index));
      calls.push(call);
    }
    for (const { id: toolUseID, name: toolName, part } of calls) {
      step('canUseTool', { mode: 'constructed', toolName, input: part.input, toolUseID, requestId: uuid(), policy: 'allow' });
      step('canUseToolAnswer', { by: 'user', behavior: 'allow', updatedInput: part.input });
    }
    say(calls.length > 0 ? t.toolDelta() : t.endDelta());
    say(t.messageStop());
    for (const { id: toolUseId, part } of calls) {
      say(t.toolResult(), (d) => {
        const answer = [{ type: 'text', text: part.answer }];
        d.message.content = [{ tool_use_id: toolUseId, type: 'tool_result', content: answer }];
        d.tool_use_result = answer;
        d.tool_result_meta = [{ id: toolUseId, permission_decision: { decision: 'accept', source: 'user_temporary' } }];
      });
      say(t.status());
    }
  };

  for (const messages of turns) {
    say(t.init());
    say(t.status());
    messages.forEach(message);
    say(t.result(), (d) => Object.assign(d, { result: messages.at(-1).at(-1).text, num_turns: messages.length }));
  }
  const header = { ...t.header, scenario: name, note: 'Constructed by the restyle suite from messages of the chat-modes recording.', constructed: true };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${[{ kind: 'header', data: header }, ...steps].map((l) => JSON.stringify(l)).join('\n')}\n`);
  return file;
}

export const QUESTION = "The shop feels slow today. What's going on?";
const LOOK = ['uptime', "psql acme -c 'select mean_ms, calls, query from slow_queries limit 4'", "psql acme -c 'explain analyze select * from orders where customer_id = 42'"].join('\n');
const FIX = "psql acme -c 'create index concurrently on orders (customer_id)'";
export const DONE = 'That search went from 3.2 seconds to 4 milliseconds.';

/** A slow shop: it looks, asks to run a look, finds a missing index, asks to add it, and says what changed. */
export const slowShop = ({ entryId, sessionId }) => [[
  [{ text: "I'll start with the database." }, { tool: 'connection_open_entry', input: { entry_id: entryId }, answer: JSON.stringify({ id: sessionId, name: 'db-01', status: 'connected' }) }],
  [{ text: 'Connected. Looking for slow queries.' }, { tool: 'terminal_execute', input: { connection_id: sessionId, command: LOOK }, answer: '3214.6 | 1893 | select * from orders where customer_id = $1' }],
  [{ text: 'Found it. One search reads **4.8 million orders** every time, because it has no index. It takes 3.2 seconds.\n\nI can add the index now. Nothing goes offline.' }, { tool: 'terminal_execute', input: { connection_id: sessionId, command: FIX }, answer: 'CREATE INDEX' }],
  [{ text: `Done. **The shop is fast again.** ${DONE}\n\n| Search | Before | Now |\n| --- | --- | --- |\n| Orders by customer | 3.2 s | 4 ms |\n| Products by name | 41 ms | 41 ms |\n\nTo see it yourself:\n\n\`\`\`sql\nexplain analyze\nselect * from orders where customer_id = 42;\n\`\`\`\n\n- The index is 103 MB\n- It was built with \`concurrently\`, so no order waited` }],
]];
