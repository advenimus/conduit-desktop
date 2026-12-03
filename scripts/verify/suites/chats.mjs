// Native Claude and Codex chats, run on the provider stand-ins. Every scenario is wrapped in
// onProviderStandIns: a device launched without the stand-ins env fails the scenario before it starts,
// so no scenario ever runs the owner's real Claude Code or Codex or uses their plan. The runnable
// scenarios prove that plumbing; the chat checks are pending until the changes that build chats
// replace them with runs.

import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { cancelSettings, openSettings } from '../lib/settings-flows.mjs';

const PASSWORD = 'verify-chats-password-1';
const PROVIDER_ROW = (program) => `[data-cv-settings] [data-cv-provider="${program}"]`;

const startLine = (s) => `${s.program} ${s.args.join(' ')}`;

function rowText(device, program) {
  return device.page.evaluate((css) => document.querySelector(css)?.innerText ?? null, PROVIDER_ROW(program));
}

/**
 * Settings, AI shows where each provider program is, its version against the tested one and, on
 * request, how it is signed in. Finding the programs starts neither; every start went to a stand-in.
 */
async function providerCheckOnStandIns(ctx) {
  const { flows } = ctx;
  const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['account-read-chatgpt'] });
  const device = await ctx.launchDevice('ch1', { env: standIns.env });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ch1'), PASSWORD);

  const found = await ctx.ui.invoke(device, 'engine_check_availability');
  ctx.checkEqual(found, { 'claude-code': true, codex: true }, 'the app finds Claude and Codex');
  ctx.checkEqual(await ctx.providerSpawns(device), [], 'finding the programs started neither of them');

  await openSettings(device, 'ai/agent');
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Sign-in not checked yet'), { label: 'the install check in Settings, AI' });
  const installed = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(installed.claude.startsWith('Claude\n') && installed.claude.includes('Version 2.1.335, tested'), `Claude shows its tested version: ${JSON.stringify(installed.claude)}`);
  ctx.check(installed.codex.startsWith('Codex\n') && installed.codex.includes('Version 0.173.0, tested'), `Codex shows its tested version: ${JSON.stringify(installed.codex)}`);
  const onOpening = new Set((await ctx.providerSpawns(device)).map(startLine));
  ctx.checkEqual([...onOpening].sort(), ['claude --version', 'codex --version'], 'opening Settings, AI only asked each program its version');

  await ctx.ui.clickText(device, 'Check sign-in', { exact: true });
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Signed in with ChatGPT plan'), { label: 'the sign-in check in Settings, AI' });
  const signedIn = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(signedIn.claude.includes('Signed in with Claude subscription'), `Claude shows the Claude subscription: ${JSON.stringify(signedIn.claude)}`);
  ctx.check(!/<email>|<org id>|<organisation>|<user id>/.test(JSON.stringify(signedIn)), 'no email, organisation or user id is shown');
  ctx.check(signedIn.claude.includes('`claude auth login --console`') && signedIn.codex.includes('codex login --with-api-key'), 'each provider says how to use your own API key in its own program');
  await ctx.shot(device, 'settings-ai-providers');
  await cancelSettings(device);

  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['claude --version', 'claude auth status --json', 'codex --version', 'codex app-server'], 'every start the app made went to a stand-in');
  ctx.checkEqual(starts.filter((s) => !s.endsWith('--version')).sort(), ['claude auth status --json', 'codex app-server'], 'the sign-in was asked once, on request');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`Settings, AI shows: ${signedIn.claude.split('\n').join(' | ')}; ${signedIn.codex.split('\n').join(' | ')}`);
}

const CODEX_PROMPT = 'SAY slow150 Hello from the stand-in model, streamed in parts.';

/**
 * A Codex chat on the stand-in: the reply streams in parts, every program start went to the stand-in,
 * and the chat ran with Conduit's settings, its own tools and the user's own `conduit` server off.
 */
async function codexReply(ctx) {
  const { flows } = ctx;
  const standIns = ctx.providerStandIns({ codex: ['stream-reply'], codexUserMcpServers: ['conduit'] });
  const device = await ctx.launchDevice('ch3', { env: standIns.env });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ch3'), PASSWORD);

  // Read in the main process, as the window would receive it, so a renderer reload cannot lose events.
  await ctx.ui.mainEval(device, (electron) => {
    const contents = electron.BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    globalThis.__cvChatStream = [];
    contents.send = (channel, ...args) => {
      if (channel === 'ai:engine-stream') globalThis.__cvChatStream.push(args[0]);
      return send(channel, ...args);
    };
  }, undefined, { label: 'record the chat stream' });
  const session = await ctx.ui.invoke(device, 'engine_create_session', { engineType: 'codex' });
  await ctx.ui.invoke(device, 'engine_send_message', { engineType: 'codex', sessionId: session.id, message: CODEX_PROMPT }, { timeoutMs: 60_000 });
  const events = (await ctx.ui.mainEval(device, () => globalThis.__cvChatStream, undefined, { label: 'read the chat stream' })).filter((p) => p.sessionId === session.id).map((p) => p.event);

  const deltas = events.filter((e) => e.type === 'text_delta').map((e) => e.content);
  ctx.check(deltas.length > 1, `the reply arrived in ${deltas.length} parts`);
  ctx.checkEqual(deltas.join(''), 'Hello from the stand-in model, streamed in parts. ', 'the reply reads in order');
  ctx.checkEqual(events.at(-1), { type: 'done' }, 'the reply ended');
  ctx.check(!events.some((e) => e.type === 'error'), `no error in the chat: ${JSON.stringify(events.filter((e) => e.type === 'error'))}`);

  const [start] = standIns.codex.state().log.filter((e) => e.method === 'thread/start');
  ctx.checkEqual(
    { reviewer: start.params.approvalsReviewer, sandbox: start.params.sandbox, shell: start.params.config['features.shell_tool'], users: start.params.config['mcp_servers.conduit.enabled'] },
    { reviewer: 'user', sandbox: 'read-only', shell: false, users: false },
    'the chat asked the user about approvals, stayed read-only, had no shell and the user\'s own conduit server off',
  );
  const own = start.params.config['mcp_servers.conduit_app'];
  ctx.checkEqual({ timeout: own?.tool_timeout_sec, token: own?.env?.CONDUIT_AGENT_TOKEN }, { timeout: 3600, token: '<set>' }, 'Conduit\'s own tools were attached with a session token and a set tool timeout');
  ctx.check(/[\\/]codex-chat$/.test(start.params.cwd), `the chat ran in Conduit's own folder: ${start.params.cwd}`);

  await ctx.ui.invoke(device, 'engine_destroy_session', { engineType: 'codex', sessionId: session.id });
  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['codex --version', 'codex app-server'], 'every start the app made went to the Codex stand-in');
  ctx.checkEqual(starts.filter((s) => s === 'codex app-server').length, 1, 'one app-server served the chat');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`a Codex chat replied: ${JSON.stringify(deltas.join(''))}`);
}

async function refusesDeviceWithoutStandIns(ctx) {
  const refused = (opts) => ctx.launchDevice('ch2', opts).then(() => null, (err) => err.message);
  const bare = await refused(undefined);
  ctx.check(bare?.includes('provider stand-ins'), `a device with no stand-ins env is refused: ${bare}`);
  const handMade = await refused({ env: { CV_PROVIDER_STAND_INS: ctx.run.tmpRoot } });
  ctx.check(handMade?.includes('provider stand-ins'), `a hand-made env is refused: ${handMade}`);
  ctx.checkEqual(ctx.liveDevices().length, 0, 'no device was started');
  ctx.step('devices without the stand-ins env were refused before they started');
}

const PENDING = [
  ['send-and-reply', 'A sent message gets a streamed reply in the chat, the first tab in the middle pane', 'needs a Claude chat that streams a reply'],
  ['tool-call-asks', "A Claude chat's tool call asks the user, and the answer is applied", 'needs every Claude tool call to ask the user'],
  ['saved-across-restart', 'Send, quit and reopen: the chat is there', 'needs chats saved encrypted on the host'],
  ['restart-shows-paused', 'After a restart a chat that was running shows as paused with a note, and nothing resumes until Continue', 'needs restart recovery'],
  ['codex-saved-across-restart', 'A Codex chat survives quit and reopen on the same conversation', 'needs Codex chats saved and resumed'],
  ['rewind-branch', 'Rewind on an own message goes back, returns the old text to the box and keeps the rewound part behind a marker', 'needs rewind for Claude chats'],
  ['lock-vault-in-use', 'Locking a vault a chat uses warns, closes its sessions and pauses the chat; reopening it lets the chat carry on', 'needs locking a vault that chats are using'],
];

export default {
  id: 'chats',
  title: 'Native Claude and Codex chats on the provider stand-ins',
  scenarios: [
    {
      id: 'provider-check-on-stand-ins',
      title: 'Settings, AI shows each provider\'s program, version and sign-in method, and every program start reaches a stand-in',
      needsBackend: false,
      run: onProviderStandIns(providerCheckOnStandIns),
    },
    {
      id: 'codex-reply',
      title: 'A Codex chat replies, streamed in parts, with Conduit\'s settings and tools',
      needsBackend: false,
      run: onProviderStandIns(codexReply),
    },
    {
      id: 'refuses-device-without-stand-ins',
      title: 'A chat scenario cannot start a device without the provider stand-ins',
      needsBackend: false,
      run: onProviderStandIns(refusesDeviceWithoutStandIns),
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
