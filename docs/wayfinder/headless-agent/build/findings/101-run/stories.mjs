// 101 run tooling (not shipped): what each iOS live UI test needs from its desktop host(s), for
// host-driver.mjs. Each story makes its users and hosts and returns { hosts, handoff, onPaired, onStep,
// onDone, onStop }. Every host runs the provider stand-ins, so no real Claude Code or Codex ever starts.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../..');
const lib = (name) => import(path.join(REPO, 'scripts/verify/lib', name));
const { launchHost, HOST_VAULT_PASSWORD } = await lib('pairing-flows.mjs');
const { hostChat, savedEvents } = await lib('pairing-chat-scenarios.mjs');
const { pendingQuestions } = await lib('approval-flows.mjs');
const { connectExternalAgent } = await lib('external-agents.mjs');
const { vaultAt } = await lib('scenario-helpers.mjs');
const { openSettings } = await lib('settings-flows.mjs');
const { clickText, withTimeout } = await lib('ui.mjs');

const LONG_CALL = { timeout: 3_600_000 };
const NO_CHATS = { codex: ['resume-part1'] };
const START_UNLOCK = '[data-cv-start-unlock]';

async function standInHost(t, user, name, recordings, settings) {
  const standIns = t.ctx.providerStandIns(recordings);
  const device = await launchHost(t.ctx, name, t.relay, user, { env: standIns.env, ...(settings ? { settings } : {}) });
  return { device, standIns };
}

/** Starts `call`, waits for the question it raises at the host, and leaves the call waiting. */
async function asking(t, device, call) {
  const before = new Set((await pendingQuestions(device)).map((q) => q.request_id));
  const running = Promise.resolve().then(call);
  running.then((r) => t.log(`${device.name}: the asking call ended (${r?.isError ? 'refused or denied' : 'ran'})`), (e) => t.log(`${device.name}: the asking call failed: ${e.message}`));
  const q = await t.ctx.waitFor(async () => (await pendingQuestions(device)).find((x) => !before.has(x.request_id)) ?? null, { timeoutMs: 15_000, label: `${device.name}: the call asks` });
  t.log(`${device.name}: asking ${q.request_id} (${q.kind})`);
  return q;
}

const shell = (agent) => () => agent.client.callTool({ name: 'local_shell_create', arguments: {} }, undefined, LONG_CALL);

function diverged(t, standIns) {
  for (const p of ['claude', 'codex']) if (standIns[p]) t.log(`${p} stand-in diverged: ${JSON.stringify(standIns[p].state().diverged)}`);
}

/** The phone links Settings, Remotes shows on `device`: [{ id, list, text }]. */
function remoteRows(device) {
  return withTimeout(device.page.evaluate(() => [...document.querySelectorAll('[data-cv-remote-row]')].map((row) => ({
    id: row.getAttribute('data-cv-remote-row'),
    list: row.closest('section')?.querySelector('h3')?.textContent ?? null,
    text: row.textContent ?? '',
  }))), 10_000, `${device.name}: read the remotes list`);
}

export const stories = {
  async pairing(t) {
    const user = await t.ctx.createUser('pro');
    const { device } = await standInHost(t, user, 'pr-host', NO_CHATS);
    return { hosts: [device], handoff: { email: user.email, password: user.password } };
  },

  async approval(t) {
    const user = await t.ctx.createUser('pro');
    const { device } = await standInHost(t, user, 'ap-host', NO_CHATS, { external_agent_mode: 'ask_for_changes' });
    const name = 'approval 101 admin login';
    return {
      hosts: [device],
      handoff: { email: user.email, password: user.password, question: name },
      async onPaired() {
        const cred = await t.ctx.flows.addEntry(device, { name, entry_type: 'credential', host: null, port: null, username: 'admin', password: 'approval-101-not-a-secret' });
        const agent = await connectExternalAgent(t.ctx, device);
        await asking(t, device, () => agent.client.callTool({ name: 'credential_read', arguments: { credential_id: cred.id, reveal: true, purpose: '101 phone approval' } }, undefined, LONG_CALL));
      },
    };
  },

  async chats(t) {
    const user = await t.ctx.createUser('pro');
    const { device, standIns } = await standInHost(t, user, 'ch-host', { codex: ['resume-part1'], claude: ['fork-rewind'], codexUserMcpServers: ['conduit'] });
    await hostChat(t.ctx, device, 'SAY first answer');
    t.log('a Codex chat ran at the host');
    return {
      hosts: [device],
      handoff: {
        email: user.email,
        password: user.password,
        hostChat: 'SAY first answer',
        hostReply: 'first answer',
        phoneMessage: 'SAY second answer',
        phoneReply: 'second answer',
        newChat: 'Remember the word APPLE. Reply ok.',
        newChatReply: 'ok',
        awaySeconds: 70,
        contentSize: process.env.CONDUIT_CONTENT_SIZE ?? null,
      },
      onStop: () => diverged(t, standIns),
    };
  },

  async rewind(t) {
    const user = await t.ctx.createUser('pro');
    const { device, standIns } = await standInHost(t, user, 'rw-host', { codex: ['resume-part1', 'fork-rewind', 'resume-part2'], claude: ['fork-rewind'], codexUserMcpServers: ['conduit'] });
    const chatId = await hostChat(t.ctx, device, 'SAY first answer');
    const at = new Date(Date.now() + 12 * 60 * 60 * 1000);
    const { scheduled } = await t.ctx.ui.invoke(device, 'scheduled_create', {
      name: 'Backup check',
      instructions: 'Check the backups on nas-01.',
      provider: 'claude',
      model: null,
      approvalMode: 'ask',
      reach: 'all',
      timing: { kind: 'daily', hour: at.getHours(), minute: at.getMinutes() },
    });
    t.log('a Codex chat ran at the host and a scheduled chat is set up twelve hours out');
    return {
      hosts: [device],
      handoff: {
        email: user.email,
        password: user.password,
        hostChat: 'SAY first answer',
        secondMessage: 'SAY second answer',
        secondReply: 'second answer',
        branchMessage: 'SAY answer on the rewound branch',
        branchReply: 'answer on the rewound branch',
        scheduled: 'Backup check',
        scheduledInstructions: 'Check the backups on nas-01.',
      },
      async onDone() {
        const events = await savedEvents(t.ctx, device, chatId);
        t.log(`at the host: ${events.filter((e) => e.type === 'rewound').length} rewind(s) in the chat`);
        const runs = (await t.ctx.ui.invoke(device, 'scheduled_list')).scheduled.find((c) => c.id === scheduled.id);
        t.log(`at the host: the scheduled chat is ${runs?.paused ? 'paused' : 'on'}`);
      },
      onStop: () => diverged(t, standIns),
    };
  },

  async chatlist(t) {
    const user = await t.ctx.createUser('pro');
    const { device, standIns } = await standInHost(t, user, 'cl-host', { codex: ['resume-part1'], claude: ['fork-rewind'], codexUserMcpServers: ['conduit'] });
    await hostChat(t.ctx, device, 'SAY first answer');
    const at = new Date(Date.now() + 12 * 60 * 60 * 1000);
    await t.ctx.ui.invoke(device, 'scheduled_create', {
      name: 'Backup check',
      instructions: 'Check the backups on nas-01.',
      provider: 'claude',
      model: null,
      approvalMode: 'ask',
      reach: 'all',
      timing: { kind: 'daily', hour: at.getHours(), minute: at.getMinutes() },
    });
    t.log('a Codex chat ran at the host and a scheduled chat is set up twelve hours out');
    return {
      hosts: [device],
      handoff: { email: user.email, password: user.password, hostChat: 'SAY first answer', searchWord: 'answer', scheduled: 'Backup check' },
      onStop: () => diverged(t, standIns),
    };
  },

  async states(t) {
    const user = await t.ctx.createUser('pro');
    const free = await t.ctx.createUser('free');
    const ask = { external_agent_mode: 'ask_for_changes' };
    const a = await standInHost(t, user, 'st-a', NO_CHATS, ask);
    const b = await standInHost(t, user, 'st-b', NO_CHATS, ask);
    const [{ id: vaultId }] = (await t.ctx.ui.invoke(a.device, 'open_vaults_list')).vaults;
    await t.ctx.ui.invoke(a.device, 'vault_trust_grant', { vaultId, password: HOST_VAULT_PASSWORD });
    const agents = { a: await connectExternalAgent(t.ctx, a.device), b: await connectExternalAgent(t.ctx, b.device) };
    let hostA = a.device;
    return {
      hosts: [a.device, b.device],
      handoff: { email: user.email, password: user.password, freeEmail: free.email, freePassword: free.password },
      async onStep(step) {
        if (step === 'paired') {
          await asking(t, a.device, shell(agents.a));
          await asking(t, b.device, shell(agents.b));
        } else if (step === 'answered') {
          t.log(`still waiting at the hosts: ${(await pendingQuestions(a.device)).length} + ${(await pendingQuestions(b.device)).length}`);
          const status = await t.ctx.quitDevice(hostA);
          if (status !== 'quit') throw new Error(`st-a did not quit normally (${status})`);
          hostA = await t.ctx.launchDevice('st-a', { env: { ...a.standIns.env, CONDUIT_DEV_RELAY_URL: t.relay.url } });
          await t.ctx.ui.waitFor(() => t.ctx.ui.exists(hostA, START_UNLOCK), { timeoutMs: 60_000, label: 'the start unlock prompt' });
          await t.ctx.ui.clickText(hostA, 'Not now', { exact: true, selector: `${START_UNLOCK} button` });
          t.log('st-a restarted with its trusted vault locked');
        } else if (step === 'saw-unlock') {
          await t.ctx.ui.invoke(hostA, 'vault_unlock', { filePath: vaultAt(t.ctx, 'st-a'), masterPassword: HOST_VAULT_PASSWORD });
          t.log('st-a unlocked at the computer');
        } else if (step === 'saw-unlocked') {
          t.log(`st-a turned off: ${await t.ctx.quitDevice(hostA)}`);
        } else if (step === 'saw-offline') {
          await openSettings(b.device, 'remotes');
          const rows = await t.ctx.waitFor(async () => {
            const listed = (await remoteRows(b.device)).filter((r) => r.list === 'On your other computers');
            return listed.length > 0 ? listed : null;
          }, { timeoutMs: 15_000, label: 'st-b lists the phone paired to st-a' });
          if (rows.length !== 1) throw new Error(`st-b lists ${rows.length} phones of other computers`);
          await clickText(b.device, 'Remove', { exact: true, selector: `[data-cv-remote-row="${rows[0].id}"] button` });
          await clickText(b.device, 'Remove', { exact: true, selector: '[role="dialog"] button:not([data-cv-remote-row] button)' });
          t.log(`st-b removed the phone's pairing with st-a (${rows[0].id})`);
        }
      },
    };
  },

  async columns(t) {
    const user = await t.ctx.createUser('pro');
    const a = await standInHost(t, user, 'co-a', { codex: ['resume-part1'], claude: ['chat-modes'], codexUserMcpServers: ['conduit'] });
    const b = await standInHost(t, user, 'co-b', NO_CHATS);
    await hostChat(t.ctx, a.device, 'SAY first answer');
    const links = [];
    return {
      hosts: [a.device, b.device],
      handoff: { email: user.email, password: user.password, hostChat: 'SAY first answer', askChat: 'Look at web-01.' },
      async onPaired() {
        const active = (await t.ctx.rows('pairings', { user_id: user.id, status: 'active' })).map((r) => r.id);
        links.push(active.find((id) => !links.includes(id)));
      },
      async onStep(step) {
        if (step === 'paired') {
          const { chatId } = await t.ctx.ui.invoke(a.device, 'chat_start', { provider: 'claude', approvalMode: 'ask' });
          const q = await asking(t, a.device, () => t.ctx.ui.invoke(a.device, 'chat_send', { chatId, text: 'Look at web-01.' }));
          t.log(`co-a: the chat asks, offering ${q.choices.join(', ')}`);
          t.writeWhole('asked', '');
        } else if (step === 'removed') {
          const row = await t.ctx.waitFor(async () => {
            const [r] = await t.ctx.rows('pairings', { id: links[1] });
            return r?.status === 'removed' ? r : null;
          }, { timeoutMs: 30_000, label: "the server ended co-b's pairing" });
          t.log(`the server ended co-b's pairing (${row.id}); co-a's is ${(await t.ctx.rows('pairings', { id: links[0] }))[0]?.status}`);
          t.writeWhole('done', '');
        }
      },
      onStop: () => diverged(t, a.standIns),
    };
  },
};
