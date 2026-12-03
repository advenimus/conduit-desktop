// Programs outside Conduit that use its tools over MCP. The harness starts each one itself, so the
// app neither started it nor handed it anything. Devices start with "Allow external agents" on
// (lib/app.mjs seededSettings) unless a scenario leaves it out.

import { connectExternalAgent, startedBy } from '../lib/external-agents.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { cancelSettings, externalAgentModeShown, setAllowExternalAgents, setExternalAgentMode } from '../lib/settings-flows.mjs';
import { askAndAnswer, pendingQuestions } from '../lib/approval-flows.mjs';
import { readDeviceSettings } from '../lib/settings-file.mjs';
import { activityFilesHold, agentActivity, agentActivityRows } from '../lib/agent-activity.mjs';
import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { invoke } from '../lib/ui.mjs';

const PASSWORD = 'verify-external-password-1';

function processGone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

async function outsideProgramConnects(ctx) {
  const { flows } = ctx;
  const device = await ctx.launchDevice('xa1');
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'xa1'), PASSWORD);
  const entry = await flows.addEntry(device, { name: 'xa1 web server', host: '10.70.0.1' });
  const agent = await connectExternalAgent(ctx, device);

  ctx.checkEqual(await startedBy(device, agent), 'harness', 'the MCP server was started by the outside program, not by the app');
  const names = (await agent.listTools()).map((t) => t.name);
  ctx.check(names.includes('entry_list'), `the outside program lists the vault tools (${names.length} tools)`);
  const listed = await agent.callTool('entry_list', {});
  ctx.check(JSON.stringify(listed).includes(entry.name), `entry_list from outside sees the vault: ${JSON.stringify(listed).slice(0, 200)}`);
  ctx.step(`outside program used the vault tools (${names.length} tools)`);

  await agent.close();
  await ctx.waitFor(() => processGone(agent.serverPid), { timeoutMs: 10_000, label: 'the outside program\'s MCP server exits when it disconnects' });
  ctx.step('outside program disconnected; its MCP server exited');
}

const SWITCH_OFF_CODE = 'EXTERNAL_AGENTS_OFF';
const SWITCH_OFF_MESSAGE =
  'External agents are turned off in Conduit. To let this program use Conduit\'s tools, ' +
  'turn on "Allow external agents" in Conduit\'s Settings, under AI.';

/** entry_list from the outside program: 'refused' (with the switch message), 'answered', or the other error. */
async function outsideCall(agent) {
  const res = await agent.callToolRaw('entry_list', {});
  if (!res.isError) return { outcome: 'answered', text: res.text };
  if (res.data?.code === SWITCH_OFF_CODE) return { outcome: 'refused', message: res.data.error, text: res.text };
  return { outcome: `error: ${res.text.slice(0, 200)}`, text: res.text };
}

async function switchOffRefuses(ctx) {
  const { flows } = ctx;
  // Left out of the seeded settings, so the device starts with the app's own default.
  const device = await ctx.launchDevice('xa2', { settings: { allow_external_agents: undefined } });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'xa2'), PASSWORD);
  const entry = await flows.addEntry(device, { name: 'xa2 web server', host: '10.70.0.2' });
  const agent = await connectExternalAgent(ctx, device);

  const fresh = await outsideCall(agent);
  ctx.checkEqual(fresh.outcome, 'refused', 'a fresh install refuses the outside program');
  ctx.check(fresh.message.includes(SWITCH_OFF_MESSAGE), `the outside program is told where to turn the switch on: ${fresh.message}`);
  ctx.check(!fresh.text.includes(entry.name), 'the refusal carries no vault data');
  const refusedRecord = (await agentActivity(device)).page.items.find((r) => r.tool === 'entry_list');
  ctx.checkEqual([refusedRecord?.result, refusedRecord?.error_code, refusedRecord?.agent.name], ['refused', SWITCH_OFF_CODE, agent.name], 'the refused call is in the agent activity log');
  ctx.step(`switch off by default: refused with "${fresh.message}", and logged`);

  ctx.checkEqual(await setAllowExternalAgents(device, true), false, 'the AI tab showed the switch off');
  const allowed = await outsideCall(agent);
  ctx.checkEqual(allowed.outcome, 'answered', 'the same program connects after the switch is turned on');
  ctx.check(allowed.text.includes(entry.name), 'entry_list sees the vault');
  ctx.checkEqual(readDeviceSettings(device).allow_external_agents, true, 'settings.json saved the switch on');
  ctx.step('turned on in Settings > AI: the same program uses the tools');

  await ctx.quitDevice(device);
  const reopened = await ctx.launchDevice('xa2');
  const afterRestart = await ctx.waitFor(async () => {
    const r = await outsideCall(agent);
    return r.outcome.includes('IPC connection error') || r.outcome.includes('not running') ? null : r;
  }, { timeoutMs: 30_000, label: 'the reopened app answers the outside program' });
  ctx.check(afterRestart.outcome !== 'refused', `after quit and reopen the switch is still on (${afterRestart.outcome})`);
  ctx.step(`quit and reopened: still allowed (${afterRestart.outcome.slice(0, 60)})`);
  // Local mode is remembered for this version, so the relaunch opens on the Vault Hub; Settings
  // opens from an open vault.
  await flows.waitForScreen(reopened, 'hub');
  await flows.openVault(reopened, vaultAt(ctx, 'xa2'), PASSWORD, { expect: 'unlocked' });

  ctx.checkEqual(await setAllowExternalAgents(reopened, false), true, 'the AI tab showed the switch on after the restart');
  const again = await outsideCall(agent);
  ctx.checkEqual(again.outcome, 'refused', 'turning the switch off refuses the program on its next call');
  ctx.step('turned off again: the next call is refused');
}

async function activityNamesTheAgent(ctx) {
  const { flows } = ctx;
  const device = await ctx.launchDevice('xa4');
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'xa4'), PASSWORD);
  const entry = await flows.addEntry(device, { name: 'xa4 web server', host: '10.70.0.4' });
  const agent = await connectExternalAgent(ctx, device);
  await agent.callTool('entry_info', { entry_id: entry.id });

  const { page } = await agentActivity(device);
  const record = page.items.find((r) => r.tool === 'entry_info');
  ctx.checkEqual(
    [record?.agent, record?.result, record?.approval, record?.asset?.name, record?.chat_id],
    [{ caller: 'outside', name: agent.name, self_declared: true }, 'ran', 'mode_full_auto', entry.name, null],
    'the log records the call with the name the program gave itself, marked self-declared, and the mode that let it run',
  );
  ctx.step(`logged: ${JSON.stringify(record)}`);

  const rows = await agentActivityRows(device);
  const shown = rows.find((r) => r.includes('entry_info'));
  ctx.check(shown?.includes(`${agent.name} (self-declared) in Vault, ${entry.name}`), `Settings > Agent activity shows the self-declared name: ${JSON.stringify(shown)}`);
  ctx.check(shown?.includes('Allowed by the Full auto mode'), 'the row says the mode let it run');
  ctx.checkEqual(activityFilesHold(device, agent.name), false, 'the name is not readable in the files on disk');
  await ctx.shot(device, 'agent-activity');
  ctx.step(`Settings > Agent activity shows "${shown?.split('\n').join(' | ')}"`);
}

/** `tool` from `agent`, answering any question it raises with `label`: {asked, agentName, ok, text}. */
async function callAnswering(device, agent, tool, args, label) {
  const { question, result } = await askAndAnswer(device, () => agent.callToolRaw(tool, args), label);
  return { asked: question !== null, agentName: question?.request.agent_name ?? null, ok: !result.isError, text: result.text };
}

async function oneModeForAll(ctx) {
  const { flows } = ctx;
  // The app's own start, as on a fresh install or after the update.
  const device = await ctx.launchDevice('xa3', { settings: { external_agent_mode: undefined } });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'xa3'), PASSWORD);
  const a = await connectExternalAgent(ctx, device, { name: 'verify-agent-a' });
  const b = await connectExternalAgent(ctx, device, { name: 'verify-agent-b' });

  ctx.checkEqual(await externalAgentModeShown(device), 'ask_for_changes', 'Settings > AI shows the external agent approval mode at Ask for changes');
  await cancelSettings(device);
  ctx.check([undefined, 'ask_for_changes'].includes(readDeviceSettings(device).external_agent_mode), "settings.json holds the app's own start");

  for (const agent of [a, b]) {
    const look = await callAnswering(device, agent, 'entry_list', {}, 'Deny');
    ctx.checkEqual([agent.name, look.asked, look.ok], [agent.name, false, true], `${agent.name}: a Look call runs without asking`);
  }
  const actA = await callAnswering(device, a, 'local_shell_create', {}, 'Allow once');
  const actB = await callAnswering(device, b, 'local_shell_create', {}, 'Deny');
  ctx.checkEqual([actA.asked, actA.agentName, actA.ok], [true, a.name, true], "agent A's Act call asked; Allow once ran it");
  ctx.checkEqual([actB.asked, actB.agentName, actB.ok], [true, b.name, false], "agent B's Act call asked too; Deny refused it");
  ctx.step('Ask for changes covers both agents: Look runs, Act asks');

  await setExternalAgentMode(device, 'full_auto');
  ctx.checkEqual(readDeviceSettings(device).external_agent_mode, 'full_auto', 'settings.json saved Full auto');
  for (const agent of [a, b]) {
    const act = await callAnswering(device, agent, 'local_shell_create', {}, 'Deny');
    ctx.checkEqual([agent.name, act.asked, act.ok], [agent.name, false, true], `${agent.name}: Full auto runs an Act call without asking`);
  }
  ctx.step('Full auto, set once in Settings, covers both agents');

  await setExternalAgentMode(device, 'ask');
  for (const agent of [a, b]) {
    const look = await callAnswering(device, agent, 'entry_list', {}, 'Allow once');
    ctx.checkEqual([agent.name, look.asked, look.ok], [agent.name, true, true], `${agent.name}: Ask asks even for a Look call`);
  }
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('Ask covers both agents: even looking asks');

  await ctx.quitDevice(device);
  const reopened = await ctx.launchDevice('xa3');
  await flows.waitForScreen(reopened, 'hub');
  await flows.openVault(reopened, vaultAt(ctx, 'xa3'), PASSWORD, { expect: 'unlocked' });
  ctx.checkEqual(await externalAgentModeShown(reopened), 'ask', 'after quit and reopen Settings still shows Ask');
  await cancelSettings(reopened);
  ctx.step('quit and reopened: the mode stayed Ask');
}

const TERMINAL_CHAT = '[data-cv-terminal-chat]';
const STRAY_KEY = 'verify-stray-key-not-real';

/** The terminal chat's pane id, once its program runs. */
function terminalSession(device) {
  return device.page.evaluate((css) => document.querySelector(`${css} [data-agent-session]`)?.getAttribute('data-agent-session') ?? null, TERMINAL_CHAT);
}

/** Types `line` and Enter into the terminal chat, as the user would at its prompt. */
function typeInTerminal(device, sessionId, line) {
  return invoke(device, 'terminal_write', { sessionId, data: [...Buffer.from(`${line}\r`)] });
}

const terminalStarts = (standIns) => standIns.claude.state().log.filter((e) => e.kind === 'terminal');
const toolCalls = (standIns) => standIns.claude.state().log.filter((e) => e.kind === 'tool-call');

/** Types `call <tool> <args>` into the terminal chat and waits for the stand-in to log the answer. */
async function callFromTerminal(ctx, device, standIns, sessionId, tool, args = {}) {
  const before = toolCalls(standIns).length;
  await typeInTerminal(device, sessionId, `call ${tool} ${JSON.stringify(args)}`);
  return ctx.waitFor(() => toolCalls(standIns)[before] ?? null, { timeoutMs: 60_000, label: `the terminal chat's ${tool} call ends` });
}

/**
 * A terminal chat runs the provider's own program (a stand-in) in a terminal pane in the Chat tab. With
 * "Allow external agents" off, as on a fresh install, it still uses Conduit's tools, because Conduit
 * started it and gave it its own token, while an outside program stays refused. Its calls go through
 * the external agent approval mode (Ask for changes: looking runs, acting asks over the window) under
 * the name Conduit gave it, and the log says Conduit started it. A stray API key never reaches it.
 */
async function terminalChatGated(ctx) {
  const { flows } = ctx;
  const standIns = ctx.providerStandIns({ claude: ['mode-ask'] });
  const device = await ctx.launchDevice('ch20', {
    env: { ...standIns.env, ANTHROPIC_API_KEY: STRAY_KEY },
    settings: { allow_external_agents: undefined, external_agent_mode: undefined },
  });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ch20'), PASSWORD);
  const entry = await flows.addEntry(device, { name: 'ch20 web server', host: '10.70.0.20' });

  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.clickText(device, 'Start in a terminal instead', { exact: true });
  const sessionId = await ctx.ui.waitFor(() => terminalSession(device), { label: 'the terminal chat runs its program' });
  const strip = await device.page.evaluate((css) => document.querySelector(`${css} [data-cv-terminal-chat-strip]`)?.innerText ?? '', TERMINAL_CHAT);
  ctx.check(strip.includes('No rewind') && strip.includes('No session cards'), `the strip lists what a terminal chat lacks: ${JSON.stringify(strip)}`);
  ctx.check(strip.includes('Works with "Allow external agents" off. Its actions follow the external agent approval mode: Ask for changes.'), 'the strip says it works with the switch off, under the external agent approval mode');

  const starts = (await ctx.providerSpawns(device)).filter((s) => s.terminal);
  // React's development double mount starts the pane's program twice and ends the first at once.
  ctx.check(starts.length > 0 && starts.every((s) => s.program === 'claude' && s.args.length === 0), `the terminal pane started Claude with no arguments, and the switch ran the stand-in: ${JSON.stringify(starts)}`);
  ctx.check(starts[0].command.startsWith('/'), `the program was started by the full path the install check found (${starts[0].command})`);
  const started = await ctx.waitFor(
    () => terminalStarts(standIns).filter((e) => !processGone(e.pid)).at(-1) ?? null,
    { label: 'the stand-in runs in the terminal' },
  );
  ctx.check(started.envNames.includes('CONDUIT_AGENT_TOKEN'), 'the program got its terminal chat token');
  ctx.check(!started.envNames.includes('ANTHROPIC_API_KEY'), `the stray API key did not reach the program (${started.envNames.join(' ')})`);
  ctx.step(`terminal chat started: ${starts[0].command}`);

  const outside = await connectExternalAgent(ctx, device);
  ctx.checkEqual((await outsideCall(outside)).outcome, 'refused', 'an outside program is still refused with the switch off');

  const look = await callFromTerminal(ctx, device, standIns, sessionId, 'entry_list');
  ctx.check(!look.isError && look.text.includes(entry.name), `with the switch off the terminal chat's Look call ran without asking: ${look.text.slice(0, 120)}`);
  ctx.checkEqual(await pendingQuestions(device), [], 'nothing was asked for looking');

  const denied = await askAndAnswer(device, () => callFromTerminal(ctx, device, standIns, sessionId, 'local_shell_create'), 'Deny', { timeoutMs: 60_000 });
  ctx.checkEqual(denied.question?.request.agent_name, 'Claude terminal chat', 'the Act call asked over the window, naming the terminal chat');
  ctx.check(denied.result.isError && denied.result.text.includes('did not allow'), `Deny refused it: ${denied.result.text.slice(0, 120)}`);
  await ctx.shot(device, 'terminal-chat');
  const allowed = await askAndAnswer(device, () => callFromTerminal(ctx, device, standIns, sessionId, 'local_shell_create'), 'Allow once', { timeoutMs: 60_000 });
  ctx.check(allowed.question !== null && !allowed.result.isError, `Allow once ran it: ${allowed.result.text.slice(0, 120)}`);
  ctx.step('Ask for changes covers the terminal chat: Look runs, Act asks over the window');

  const records = (await agentActivity(device)).page.items.filter((r) => r.tool === 'entry_list' || r.tool === 'local_shell_create');
  ctx.checkEqual(
    records.map((r) => [r.tool, r.agent.caller, r.agent.name, r.agent.self_declared, r.result]).map(String).sort(),
    [
      ['entry_list', 'outside', outside.name, true, 'refused'],
      ['entry_list', 'terminal', 'Claude terminal chat', false, 'ran'],
      ['local_shell_create', 'terminal', 'Claude terminal chat', false, 'denied'],
      ['local_shell_create', 'terminal', 'Claude terminal chat', false, 'ran'],
    ].map(String).sort(),
    'the activity log names the terminal chat as Conduit started it',
  );

  // The allowed local shell opened in a tab of its own; the terminal chat is still in the Chat tab.
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.clickText(device, 'Open as a normal chat', { exact: true });
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await ctx.waitFor(() => processGone(started.pid), { timeoutMs: 10_000, label: "the terminal chat's program ends" });
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the stand-in saw nothing unexpected');
  ctx.step('"Open as a normal chat" ended the program and opened a normal chat');
}

export default {
  id: 'external-agents',
  title: 'Programs outside Conduit using its tools',
  scenarios: [
    { id: 'outside-program-connects', title: 'An outside program connects over MCP, uses the vault tools and leaves nothing running', needsBackend: false, run: outsideProgramConnects },
    { id: 'switch-off-refuses', title: 'With "Allow external agents" off (the default) an outside program is refused with the message; on, it connects and stays on after a restart; off again, it is refused', needsBackend: false, run: switchOffRefuses },
    { id: 'activity-names-the-agent', title: "An outside program's call shows in Settings > Agent activity under the name it gave itself, marked self-declared", needsBackend: false, run: activityNamesTheAgent },
    { id: 'one-mode-for-all', title: 'With the switch on, one approval mode covers every external agent and starts at Ask for changes', needsBackend: false, run: oneModeForAll },
    // Chat scenarios wrap their run in onProviderStandIns (lib/chat-guard.mjs).
    { id: 'terminal-chat-gated', title: 'A terminal chat works with "Allow external agents" off and is gated like an external agent: Look runs, Act asks over the window', needsBackend: false, run: onProviderStandIns(terminalChatGated) },
  ],
};
