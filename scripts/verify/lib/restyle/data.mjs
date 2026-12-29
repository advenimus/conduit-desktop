// What the sample vault has been doing: shells with something on them, connections, agents and
// passwords. Fictional, and dated from the suite's fixed clock. The vault itself is lib/promo-data.mjs.

import { answerCalls } from './steps.mjs';
import { START, minutesAgo } from './clock.mjs';

const HOUR = 60;
const DAY = 24 * HOUR;
const RED = '\x1b[1;31m';
const GREEN = '\x1b[1;32m';
const OFF = '\x1b[0m';

/** The addresses the entries keep on screen while they talk to a local test server. */
export const ADDRESS = Object.freeze({
  web: { host: '10.0.10.11', port: 22, username: 'deploy' },
  db: { host: '10.0.20.4', port: 22, username: 'postgres' },
  api: { host: '10.0.10.12', port: 22, username: 'deploy' },
  lb: { host: '10.0.10.2', port: 22, username: 'ops' },
});

export const SHELLS = Object.freeze({
  web: {
    host: 'web-01',
    typing: 'sudo systemctl reload nginx',
    motd: 'Welcome to Ubuntu 24.04.2 LTS (GNU/Linux 6.8.0-52-generic x86_64)\r\n\r\n  System load:  0.21               Processes:             118\r\n  Usage of /:   41.3% of 58.1GB    Users logged in:       1\r\n  Memory usage: 34%                IPv4 address for eth0: 10.0.10.11',
    history: [
      { cmd: 'systemctl status nginx --no-pager | head -4', out: `${GREEN}●${OFF} nginx.service - A high performance web server\r\n     Loaded: loaded (/lib/systemd/system/nginx.service; enabled)\r\n     Active: ${GREEN}active (running)${OFF} since Mon 2028-03-06 06:12:41 UTC; 8 days ago\r\n   Main PID: 1182 (nginx)` },
      { cmd: 'tail -n 3 /var/log/nginx/access.log', out: '10.0.10.2 - - [14/Mar/2028:10:21:07] "GET /healthz HTTP/1.1" 200 2\r\n10.0.10.2 - - [14/Mar/2028:10:21:12] "GET /api/orders HTTP/1.1" 200 1840\r\n10.0.10.2 - - [14/Mar/2028:10:21:13] "GET /static/app.js HTTP/1.1" 304 0' },
    ],
  },
  db: {
    host: 'db-01',
    typing: '',
    motd: 'Welcome to Ubuntu 24.04.2 LTS\r\n\r\n  System load:   7.81\r\n  Usage of /:    52.6% of 98.1GB\r\n  Memory usage:  71%\r\n',
    history: [
      { cmd: 'uptime', out: ' 10:21:07 up 96 days,  5:12,  1 user,  load average: 7.81, 7.44, 6.90' },
      { cmd: "psql acme -c 'select mean_ms, calls, query from slow_queries limit 4'", out: ` mean_ms | calls | query\r\n---------+-------+---------------------------------------------\r\n  ${RED}3214.6${OFF} |  1893 | select * from orders where customer_id = $1\r\n    41.2 |  5120 | select * from products where slug = $1\r\n    12.7 |  9981 | select * from carts where id = $1\r\n     3.1 | 48213 | select * from sessions where id = $1\r\n(4 rows)` },
      { cmd: "psql acme -c 'explain analyze select * from orders where customer_id = 42'", out: ` Seq Scan on orders  (rows=4812907)\r\n   Filter: (customer_id = 42)\r\n   Rows removed by filter: ${RED}4812871${OFF}\r\n Execution time: 3198.402 ms` },
    ],
  },
});

const recent = (entryId, protocol, lastOutcome, minutes, count) => ({
  entryId, protocol, lastOutcome, count, lastStartedAt: minutesAgo(minutes), lastEndedAt: lastOutcome === 'open' ? null : minutesAgo(minutes - 4), lastDurationMs: lastOutcome === 'open' ? null : 240_000,
});
const past = (id, entryId, protocol, minutes, outcome, durationMin = null) => ({
  id, entryId, protocol, startedAt: minutesAgo(minutes), endedAt: durationMin === null ? null : minutesAgo(minutes - durationMin), durationMs: durationMin === null ? null : durationMin * 60_000, outcome,
});
const agentCall = (tool, outcome, entryId, minutes) => ({ at: minutesAgo(minutes), tool, outcome, durationMs: 180, entryId, sessionId: null });
const isUp = (entryId, status, host, port, latencyMs = null) => [entryId, { entryId, status, host, port, latencyMs, checkedAt: minutesAgo(0) }];

/** Home, the entry pages and the folder page read these instead of a history this device does not have. */
export function fillHistory(device, ids) {
  return answerCalls(device, {
    connection_history_recent: [
      recent(ids.web, 'ssh', 'closed', 17, 14),
      recent(ids.db, 'ssh', 'closed', 41, 9),
      recent(ids.dc, 'rdp', 'closed', 52, 5),
      recent(ids.grafana, 'web', 'closed', 190, 11),
      recent(ids.mac, 'vnc', 'failed', DAY + 40, 3),
      recent(ids.api, 'ssh', 'closed', 2 * DAY + 90, 7),
    ],
    connection_history_for_entry: {
      byEntry: {
        [ids.web]: [
          past('h1', ids.web, 'ssh', 3 * HOUR, 'closed', 65),
          past('h2', ids.web, 'ssh', DAY + 3 * HOUR, 'failed'),
          past('h3', ids.web, 'ssh', 2 * DAY, 'dropped', 12),
          past('h4', ids.web, 'ssh', 3 * DAY, 'interrupted'),
          past('h5', ids.web, 'ssh', 4 * DAY, 'closed', 1),
        ],
      },
      other: [],
    },
    connection_history_start: { id: 'restyle-open' },
    connection_history_end: null,
    password_age_list: [
      { entryId: ids.admin, setAt: minutesAgo(400 * DAY), source: 'created' },
      { entryId: ids.pg, setAt: minutesAgo(250 * DAY), source: 'history' },
    ],
    ai_activity_recent: {
      logFound: true,
      items: [
        agentCall('terminal_execute', 'success', ids.web, 12),
        agentCall('terminal_read_pane', 'success', ids.db, 14),
        agentCall('entry_list', 'success', null, 21),
        agentCall('rdp_screenshot', 'success', ids.dc, 34),
        agentCall('credential_read', 'access_denied', ids.admin, 41),
        agentCall('terminal_execute', 'error', ids.api, 63),
      ],
    },
    reachability_check: {
      byEntry: Object.fromEntries([
        isUp(ids.web, 'reachable', '10.0.10.11', 22, 24),
        isUp(ids.web2, 'refused', '10.0.10.14', 22),
        isUp(ids.api, 'timeout', '10.0.10.12', 22),
        isUp(ids.lb, 'reachable', '10.0.10.2', 22, 3),
        isUp(ids.dc, 'unreachable', '10.0.10.5', 3389),
        isUp(ids.fs, 'reachable', '10.0.10.6', 3389, 11),
        isUp(ids.grafana, 'not_found', 'grafana.acme.example', 443),
      ]),
      other: { status: 'not_checkable', host: null, port: null, latencyMs: null, checkedAt: minutesAgo(0) },
    },
  });
}

/** Two changes to review and a local backup that is ten days old, for Needs attention. */
export const needsAttention = (device) => device.page.evaluate(async (backedUp) => {
  const { useSyncStore } = await import('/src/stores/syncStore.ts');
  const { useVaultStore } = await import('/src/stores/vaultStore.ts');
  const state = useSyncStore.getState().state;
  useSyncStore.setState({ state: { ...state, status: { ...state.status, conflictCount: 2 } } });
  useVaultStore.setState({ localBackupState: { status: 'backed-up', lastBackedUpAt: backedUp, error: null, enabled: true, backupPath: '/tmp', retentionDays: 7 } });
}, minutesAgo(10 * DAY));

const VAULT = Object.freeze({ id: 'v1', name: 'Acme Infrastructure', kind: 'personal' });
const CHAT = Object.freeze({ chat_id: 'c1', chat_name: 'The shop feels slow today', chat_title: 'The shop feels slow today', provider: 'claude', agent: { caller: 'conduit', name: 'Claude', self_declared: false } });
const NO_CHAT = Object.freeze({ chat_id: null, chat_name: null, chat_title: null, provider: null });
const asset = (id, name) => ({ id, name, session_id: null });
const action = (n, minutes, over) => ({
  id: `a${n}`, at: START - minutes * 60_000 - 30_000, duration_ms: 180, ...CHAT, tool: 'terminal_execute', request: 'terminal_execute', tool_class: 'act', vault: VAULT, asset: null, summary: null,
  result: 'ran', error_code: null, approval: 'mode_ask_for_changes', asked: null, answered_by: null, kinds: ['tool'], outcome: 'allowed', was_asked: false, ...over,
});

/** The Agent activity page: a chat's work, a program outside Conduit, a paired phone, a denial and an error. */
export function activityLog(ids) {
  const items = [
    action(1, 12, {
      asset: asset(ids.db, 'db-01'), summary: "psql acme -c 'create index concurrently on orders (customer_id)'", approval: 'once', was_asked: true,
      asked: { kind: 'normal', about: 'tool_call', mode: 'ask_for_changes' }, answered_by: { via: 'window', phone: null, verified: false },
    }),
    action(2, 13, { asset: asset(ids.db, 'db-01'), summary: 'uptime' }),
    action(3, 14, { tool: 'connection_open_entry', request: 'connection_open_entry', asset: asset(ids.db, 'db-01'), approval: 'none_needed' }),
    action(4, 41, {
      ...NO_CHAT, agent: { caller: 'outside', name: 'claude-code', self_declared: true }, tool: 'credential_read', request: 'credential_read', tool_class: 'always-ask', kinds: ['tool', 'secret'],
      asset: asset(ids.admin, 'Domain Admin'), result: 'denied', outcome: 'denied', approval: 'denied', was_asked: true,
      asked: { kind: 'always_ask', about: 'reveal', mode: null }, answered_by: { via: 'phone', phone: "Alex's iPhone", verified: true },
    }),
    action(5, 26 * HOUR, { ...NO_CHAT, provider: 'codex', agent: { caller: 'terminal', name: 'Codex', self_declared: false }, tool: 'rdp_screenshot', request: 'rdp_screenshot', tool_class: 'look', approval: 'none_needed', asset: asset(ids.dc, 'DC-01') }),
    action(6, 27 * HOUR, { asset: asset(ids.api, 'api-01'), summary: 'docker restart api', result: 'failed', outcome: 'failed', error_code: 'TIMEOUT' }),
    action(7, 28 * HOUR, { ...NO_CHAT, agent: { caller: 'remote', name: "Alex's iPhone", self_declared: false }, tool: 'chat.send', request: 'chat.send', tool_class: null, vault: null, approval: 'none_needed', kinds: ['phone'] }),
  ];
  return { status: 'saved', skipped: 0, breaks: 0, page: { items, total: items.length, hiddenLocked: 2, vaults: [{ id: VAULT.id, name: VAULT.name }], agents: ['Claude', 'Codex', 'claude-code'], providers: ['claude', 'codex'] } };
}
