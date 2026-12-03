// Proves the harness: isolated devices, sign-in, vault create in the run's cloud folder, local
// mode, IPC entry edits, an MCP client on the device socket, screenshots and clean shutdown.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from '../lib/run-context.mjs';
import { waitForToast } from '../lib/ui-forms.mjs';

const VAULT_PASSWORD = 'verify-smoke-password-1';

async function twoDevices(ctx) {
  const { flows, ui } = ctx;
  const user = await ctx.createUser('free');
  ctx.step(`created Free user ${user.email}`);

  const [a, b] = await Promise.all([ctx.launchDevice('a'), ctx.launchDevice('b')]);
  await Promise.all([flows.waitForScreen(a, 'auth'), flows.waitForScreen(b, 'auth')]);
  await ctx.shot(a, 'sign-in-screen');

  const who = await flows.signIn(a, user);
  ctx.checkEqual(who, { email: user.email, tier: 'free' }, 'device a is signed in as the Free test user');
  ctx.step(`device a signed in (${who.tier})`);
  await ctx.shot(a, 'hub-signed-in');

  const vaultPath = path.join(ctx.cloudDir, 'Smoke.conduit');
  await flows.createVault(a, vaultPath, VAULT_PASSWORD);
  ctx.check(fs.existsSync(vaultPath), `vault file exists at ${vaultPath}`);
  const sync = await ui.readSyncState(a);
  ctx.check(sync.vault?.shared === true, `the cloud-folder vault counts as shared (sync.vault=${JSON.stringify(sync.vault)})`);
  ctx.checkEqual(sync.vault?.fileName, 'Smoke.conduit', 'sync state names the open vault');
  const leases = await ctx.waitFor(async () => {
    const rows = await ctx.leaseRows(user.email);
    return rows.some((r) => r.status === 'active') ? rows : null;
  }, { timeoutMs: 20_000, label: 'an active device lease for the Free user' });
  ctx.step(`vault created; ${leases.length} lease row(s), device limit ${JSON.stringify(sync.deviceLimit)}`);
  await ctx.shot(a, 'vault-created');

  await flows.enterLocalMode(b);
  const hubText = await ui.bodyText(b);
  ctx.check(hubText.includes('Open Vault File') && hubText.includes('New Vault'), 'device b shows the vault hub actions');
  await ctx.shot(b, 'hub-local-mode');
}

async function ipcAndMcp(ctx) {
  const { flows } = ctx;
  const device = await ctx.launchDevice('m');
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'SmokeLocal.conduit'), VAULT_PASSWORD);

  const entry = await flows.addEntry(device, { name: 'Smoke host', host: '10.1.2.3' });
  ctx.check(typeof entry?.id === 'string', 'entry_create returned an entry id');
  await flows.updateEntry(device, entry.id, { name: 'Smoke host renamed' });
  ctx.step(`entry ${entry.id} created and renamed through IPC`);

  const mcp = await ctx.connectMcp(device);
  const tools = await mcp.listTools();
  ctx.check(tools.some((t) => t.name === 'entry_list'), `MCP lists entry_list (${tools.length} tools)`);
  const listed = await mcp.callTool('entry_list', {});
  const names = JSON.stringify(listed);
  ctx.check(names.includes('Smoke host renamed'), `MCP entry_list sees the renamed entry: ${names.slice(0, 300)}`);
  ctx.step('MCP client on the device socket sees the IPC edit');

  await flows.deleteEntry(device, entry.id);
  const remaining = await flows.listEntries(device);
  ctx.check(!remaining.some((e) => e.id === entry.id), 'entry_delete removed the entry');
  await ctx.shot(device, 'after-ipc-edits');
}

async function removedDefaultAgent(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('r', { settings: { default_engine: 'gemini' } });
  await flows.enterLocalMode(device);
  const notice = await waitForToast(device, 'Gemini CLI is no longer available', { timeoutMs: 20_000 });
  ctx.check(notice.message?.includes('New agents open in Claude Code'), `the notice says new agents open in Claude Code: ${notice.message}`);
  ctx.checkEqual(notice.actions, ['Open Settings'], 'the notice offers a way to Settings');
  const saved = await ctx.waitFor(async () => {
    const s = await ui.invoke(device, 'settings_get');
    return s.removed_agent_notice === null ? s : null;
  }, { timeoutMs: 10_000, label: 'the fallback saved after the notice' });
  ctx.checkEqual(saved.default_engine, 'claude-code', 'the saved default agent is now Claude Code');
}

/** In the device's main process: the user's install paths start the stand-ins, and an Agent SDK chat replays a recording. */
async function standInsInDevice(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['resume-after-restart'], codex: ['stream-reply'] });
  const device = await ctx.launchDevice('sp', { env: standIns.env });
  const sdk = pathToFileURL(path.join(REPO, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'sdk.mjs')).href;
  const seen = await ctx.ui.mainEval(device, async (_electron, { sdkUrl, cwd }) => {
    const cp = process.getBuiltinModule('node:child_process');
    const versions = [
      cp.execFileSync('/opt/homebrew/bin/codex', ['--version'], { encoding: 'utf8' }).trim(),
      cp.execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim(),
    ];
    const { query } = await globalThis.__cvImport(sdkUrl);
    let close;
    const open = new Promise((resolve) => (close = resolve));
    async function* prompt() {
      yield { type: 'user', message: { role: 'user', content: 'Remember the code word PELICAN. Reply ok.' }, parent_tool_use_id: null };
      await open;
    }
    const q = query({
      prompt: prompt(),
      options: {
        pathToClaudeCodeExecutable: `${process.env.HOME}/.local/bin/claude`,
        cwd,
        env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin', TMPDIR: process.env.TMPDIR },
        settingSources: [],
        tools: [],
        strictMcpConfig: true,
        settings: { disableClaudeAiConnectors: true },
        includePartialMessages: true,
        permissionMode: 'default',
        canUseTool: async (_name, input) => ({ behavior: 'allow', updatedInput: input }),
        mcpServers: { conduit: { type: 'stdio', command: 'node', args: [] } },
      },
    });
    const replies = [];
    for await (const m of q) {
      if (m.type === 'assistant') for (const b of m.message.content) if (b.type === 'text') replies.push(b.text);
      if (m.type === 'result') close();
    }
    return { versions, replies, spawns: globalThis.__cvProviderSpawns.map((s) => [s.program, s.command]) };
  }, { sdkUrl: sdk, cwd: device.home }, { label: 'run the provider stand-ins', timeoutMs: 30_000 });

  ctx.checkEqual(seen.versions, ['codex-cli 0.173.0', '2.1.335 (Claude Code)'], 'the device runs the stand-ins for the user\'s install paths');
  ctx.checkEqual(seen.replies, ['ok'], 'an Agent SDK chat in the device replays the recorded reply');
  ctx.checkEqual(seen.spawns.map(([program]) => program), ['codex', 'claude', 'claude'], 'every provider start went to a stand-in');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
}

export default {
  id: 'smoke',
  title: 'Harness smoke test',
  scenarios: [
    { id: 'two-devices', title: 'Free user creates a cloud-folder vault; a second device in local mode shows the hub', run: twoDevices },
    { id: 'ipc-and-mcp', title: 'Local-mode device: entry create/edit/delete over IPC, seen by an MCP client', run: ipcAndMcp },
    { id: 'removed-default-agent', title: 'A saved default agent Conduit no longer hosts opens Claude Code, with a one-time notice', run: removedDefaultAgent },
    { id: 'provider-stand-ins', title: 'A device launched with provider stand-ins runs them for every Claude and Codex start; an Agent SDK chat replays a recording', needsBackend: false, run: standInsInDevice },
  ],
};
