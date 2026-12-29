// What the chat-states area shows: made-up chats and questions for one sample vault. Nothing here is
// real, and nothing looks like a secret's value. Messages are the shapes of
// electron/services/chats/chat-events.ts, questions those of src/components/ai/ApprovalQuestionBody.tsx.

import sharp from 'sharp';
import { minutesAgo } from './clock.mjs';

const VAULT = Object.freeze({ id: 'chat-states-vault', name: 'Acme Infrastructure' });
const HERE = Object.freeze({ via: 'window', phone: null, verified: false });
const PHONE = Object.freeze({ via: 'phone', phone: 'Work iPhone', verified: true });
const answered = (choice, note = null, by = HERE) => ({ choice, note, by });
const STOPPED = Object.freeze({ choice: 'stopped', note: null, by: null });

/** Ids in the order of the list, so two messages never share one. */
export const numbered = (messages, prefix = 'm') => messages.map((m, i) => ({ ...m, id: `${prefix}${i}` }));

export const user = (text, more = {}) => ({ role: 'user', text, ...more });
export const agent = (...blocks) => ({ role: 'agent', blocks });
export const say = (text) => ({ kind: 'text', text });
export const think = (text) => ({ kind: 'thinking', text });
export const tool = (id, name, input, status = 'done', more = {}) => ({ kind: 'tool', id, name: `mcp__conduit__${name}`, input, status, ...more });
const run = (id, command, status, more) => tool(id, 'terminal_execute', { command }, status, more);
const opened = (id, sessionId, name) => tool(id, 'connection_open_entry', { name }, 'done', { output: JSON.stringify({ id: sessionId }) });

/** A screen a tool could have captured: a status page, drawn here so no real one is needed. */
async function statusPage() {
  const rows = [['web-01', 'Healthy', '#1a7f37'], ['api-01', 'Healthy', '#1a7f37'], ['db-01', 'Slow queries', '#9a6700']];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="400" font-family="Helvetica, Arial, sans-serif">
    <rect width="880" height="400" fill="#f6f8fa"/><rect width="880" height="56" fill="#24292f"/>
    <text x="28" y="36" fill="#ffffff" font-size="20">Acme shop status</text>
    ${rows.map(([host, state, color], i) => `<rect x="28" y="${84 + i * 92}" width="824" height="72" rx="8" fill="#ffffff" stroke="#d0d7de"/>
    <circle cx="62" cy="${120 + i * 92}" r="9" fill="${color}"/><text x="90" y="${127 + i * 92}" font-size="20" fill="#24292f">${host}</text>
    <text x="824" y="${127 + i * 92}" text-anchor="end" font-size="18" fill="${color}">${state}</text>`).join('')}
  </svg>`;
  return (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
}

const ANSWER = `## Why the shop is slow

The web servers are fine. The time goes into **one query** on \`db-01\`.

### What I checked

- nginx on web-01 answers in 3 ms
- db-01 has a load of 7.81 on 4 cores
- The \`orders\` table has no index on \`customer_id\`

1. Add the index without locking the table
2. Watch the slow query log for ten minutes
3. Tidy up the old release folders later

| Server | Load | Memory | Disk used | Slowest request | Note |
| --- | --- | --- | --- | --- | --- |
| web-01 | 0.21 | 34% | 41.3% | 0.2 s | Healthy |
| api-01 | 0.64 | 48% | 38.0% | 3.4 s | Waits on the database |
| db-01 | 7.81 | 71% | 52.6% | 3.2 s | Sequential scan on orders |

\`\`\`sql
create index concurrently if not exists orders_customer_id_idx
  on orders (customer_id, created_at desc);
\`\`\`

> Creating an index concurrently takes longer, but the shop stays open while it builds.

The steps follow the [PostgreSQL notes on indexes](https://www.postgresql.org/docs/current/sql-createindex.html), and the graph is here:

![Checkout latency, last 7 days](https://grafana.acme.example/render/checkout.png)`;

const LONG = `Here is what I know so far. The slowness started on Friday evening, a few hours after the release went out. Support has five tickets about checkout taking ten seconds or more, all from customers with a long order history. New customers do not see it. We did not change the database server itself, but the release did add an order summary to the checkout page.

Please check web-01, api-01 and db-01. Do not restart anything without asking me first, because the Saturday sale is still running and a restart would empty carts.`;

const LONG_COMMAND = 'for host in web-01 web-02 api-01 api-02; do echo "== $host"; ssh deploy@$host "journalctl -u shop --since \'2 hours ago\' --no-pager | grep -E \'(timeout|upstream|502|504)\' | awk \'{print $1, $2, $3, $NF}\' | sort | uniq -c | sort -rn | head -20"; done';

const TIDIED = Object.freeze({
  action: 'tidied',
  merged: [{
    vault: VAULT, memory_id: 'mem-4', text: 'Restarts on web-01 wait until after 22:00.', edit: null,
    absorbed: [{ action: 'forgotten', vault: VAULT, memory_id: 'mem-5', text: 'Do not restart web-01 during the day.' }],
  }],
  dropped: [{ action: 'forgotten', vault: VAULT, memory_id: 'mem-6', text: 'web-01 runs Ubuntu 22.04.' }],
});
const change = (action, memoryId, text, more = {}) => ({ action, vault: VAULT, memory_id: memoryId, text, at: minutesAgo(3), ...more });

/** Every kind of message in one chat. `sessions` are the ids the four session cards open. */
export async function everyMessage(sessions) {
  const picture = await statusPage();
  return numbered([
    { role: 'memories', count: 3, locked: 1, unreadable: 0 },
    user('The shop feels slow today. Can you find out why?', { context: 'About web-01 in Acme Infrastructure', messageId: 'u1' }),
    agent(
      think('The user says the shop is slow. Start with the web server, then follow the slow requests to whatever answers them.'),
      say('I will start on web-01 and follow the slow requests from there.'),
      run('t-done', 'systemctl status nginx --no-pager | head -4', 'done', { output: 'nginx.service - A high performance web server\n     Active: active (running) since Mon 2028-03-06; 8 days ago', answer: answered('once'), asked: { toolClass: 'act', target: 'web-01', summary: null } }),
      run('t-failed', 'tail -n 200 /var/log/nginx/slow.log', 'error', { output: "tail: cannot open '/var/log/nginx/slow.log' for reading: No such file or directory" }),
      run('t-refused', 'sudo systemctl restart nginx', 'error', { refused: true, output: 'The user said no.', answer: answered('deny', 'Not during the sale. Ask again after 22:00.', PHONE) }),
      run('t-cut', 'du -sh /var/www/shop/releases/*', 'cut_off'),
      run('t-long', LONG_COMMAND, 'done', { output: '     14 upstream timed out (110: Connection timed out)', answer: answered('asset_in_chat') }),
      run('t-running', 'sudo journalctl -u shop --since "1 hour ago" --no-pager', 'running'),
    ),
    user(LONG, { messageId: 'u2' }),
    agent(think('Restarts are off the table. Read the database next: slow queries first, then the plan of the worst one.'), say(ANSWER)),
    user('Show me the status page.', { messageId: 'u3' }),
    agent(
      tool('t-shot', 'website_screenshot', { url: 'https://status.acme.example' }, 'done', { output: 'Screenshot taken.', images: [{ kind: 'image', mediaType: 'image/png', data: picture }] }),
      tool('t-shot-old', 'rdp_screenshot', { name: 'dc-01' }, 'done', { output: 'Screenshot taken.', images: [{ kind: 'removed', reason: 'expired' }, { kind: 'removed', reason: 'gone' }] }),
      say('The status page marks db-01 as slow. The other servers are healthy.'),
    ),
    user('Open the servers so I can watch.', { messageId: 'u4' }),
    agent(
      opened('t-open-agent', sessions.agent, 'db-01'),
      opened('t-open-you', sessions.you, 'web-01'),
      opened('t-open-manual', sessions.manual, 'api-01'),
      opened('t-open-closed', sessions.closed, 'lb-01'),
      say('All four are open.'),
    ),
    { role: 'receipt', title: 'Show a secret to an agent?', answer: answered('once') },
    { role: 'receipt', title: 'Type a secret outside its asset?', answer: answered('deny', 'Use the key that is saved for db-01.', PHONE) },
    { role: 'receipt', title: 'Run a command on web-01?', answer: STOPPED },
    { role: 'memory', note: 'n1', undone: false, change: change('saved', 'mem-1', 'The shop database is db-01. Its slow query log is on by default.') },
    { role: 'memory', note: 'n2', undone: false, change: change('saved', 'mem-2', 'Deploys go out on Friday afternoons.', { waiting: true }) },
    { role: 'memory', note: 'n3', undone: false, kept: true, change: change('edited', 'mem-3', 'Checkout is served by api-01.', { before: 'Checkout is served by web-01.', waiting: true }) },
    { role: 'memory', note: 'n4', undone: true, change: change('saved', 'mem-7', 'The sale ends on Sunday.') },
    { role: 'memory', note: 'n5', undone: false, change: change('forgotten', 'mem-8', 'web-02 is the standby server.') },
    { role: 'memory', note: 'n6', undone: false, change: TIDIED },
    { role: 'memory_offer', offer: 'o1', status: 'open' },
    { role: 'memory_offer', offer: 'o2', status: 'declined' },
    { role: 'memory_offer', offer: 'o3', status: 'created' },
    {
      role: 'part', how: 'rewound', at: Date.parse(minutesAgo(6)),
      hidden: numbered([
        user('Restart the database to clear it up.'),
        agent(say('I would not restart it during the sale. I can, if you still want that.'), run('t-hidden', 'uptime', 'done', { output: 'load average: 7.81, 7.44, 6.90' })),
      ], 'h'),
    },
    user('Carry on, but leave the database running.', { messageId: 'u5' }),
    { role: 'note', tone: 'info', text: 'This chat now uses Claude Opus. It takes effect with your next message.' },
    { role: 'note', tone: 'error', text: 'Claude could not answer. Try again in a minute.', detail: 'API Error: 529 {"type":"overloaded_error","message":"Overloaded"}' },
  ]);
}

/** A short chat that a question, or one of the edges, sits at the end of. */
export const shortChat = (...tail) => numbered([
  user('The shop feels slow today. Can you find out why?', { messageId: 'u1' }),
  agent(say('I will start on web-01 and follow the slow requests from there.'), ...tail),
]);

/** A reply that is still being written: a finished call, one that runs, a session and a question's row. */
export const busyChat = (sessionId) => numbered([
  user('The shop feels slow today. Can you find out why?', { context: 'About web-01 in Acme Infrastructure', messageId: 'u1' }),
  agent(
    say('I will start on web-01 and follow the slow requests from there. The load there is low, so the time is spent behind it.'),
    run('b-done', 'systemctl status nginx --no-pager | head -4', 'done', { output: 'Active: active (running)', answer: answered('once') }),
    opened('b-open', sessionId, 'db-01'),
    run('b-long', LONG_COMMAND, 'done', { output: '14 upstream timed out' }),
    run('b-running', 'psql acme -c "select mean_ms, calls, query from slow_queries limit 4"', 'running'),
  ),
]);

const base = (requestId, detail, more = {}) => ({ request_id: requestId, kind: 'normal', choices: ['once', 'deny'], vault: VAULT, agent_name: 'Claude', mode: 'ask_for_changes', detail, ...more });
const call = (toolName, summary, target, more = {}) => ({ type: 'tool_call', tool: toolName, tool_class: 'act', target, summary, ...more });
const always = { kind: 'always_ask' };

/** One of each question, by the name its stops carry. */
export const QUESTIONS = Object.freeze({
  command: base('q-command', call('terminal_execute', 'sudo systemctl restart nginx', 'web-01'), { choices: ['once', 'asset_in_chat', 'deny'] }),
  reveal: base('q-reveal', { type: 'reveal', secret_kind: 'credential', target_id: 'c1', target_name: 'Postgres admin', owner_name: 'db-01', purpose: 'To connect pgAdmin on your computer and look at the query plan.' }, always),
  'type-secret': base('q-type', {
    type: 'type_secret',
    secrets: [{ secret_kind: 'secret', target_id: 's1', target_name: 'sudo password', owner_name: 'web-01', part: 'password' }],
    destination: { kind: 'session', name: 'db-01', connection_type: 'ssh', address: '10.0.20.4' },
    summary: 'sudo -S systemctl reload postgresql <{{sudo password}}',
  }, always),
  'new-server': base('q-server', call('connection_open', 'ssh deploy@10.0.10.20', 'staging-02', { reason: 'new_server' }), always),
  schedule: base('q-schedule', call('scheduled_chat_create', null, null, {
    schedule: {
      action: 'create', current_name: null, name: 'Morning shop check', provider: 'claude', model: null, effort: null,
      instructions: 'Check that last night\'s backup of db-01 finished and is not empty. Then read the slow query log and tell me about anything slower than one second.',
      approval_mode: 'ask_for_changes', vaults: { kind: 'all' }, timing: { kind: 'daily', hour: 7, minute: 30 }, paused: false, changes: [],
    },
  }), always),
  'always-asks': base('q-always', call('terminal_execute', 'rm -rf /var/www/shop/releases/2028-02-11', 'web-01', { reason: 'deletes_files' }), always),
  'long-command': base('q-long', call('terminal_execute', LONG_COMMAND, 'web-01'), { choices: ['once', 'asset_in_chat', 'deny'] }),
});
