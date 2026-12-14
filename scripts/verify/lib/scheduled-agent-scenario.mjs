// An agent setting up a scheduled chat with Conduit's tools: every create, change, pause, resume and
// delete asks the user with Once or Deny only, even in Full auto. The agent is a terminal chat on the
// provider stand-ins, so its calls go through Conduit's real MCP server and the socket.

import { answerQuestion, askAndAnswer, pendingQuestions, waitForQuestion } from './approval-flows.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { callFromTerminal, processGone, startTerminalChat, terminalStarts } from './terminal-chat-flows.mjs';

const PASSWORD = 'verify-scheduled-password-20';
const ASK_MS = 60_000;

const NEW = {
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  approval_mode: 'full_auto',
  vaults: 'all',
  timing: { kind: 'daily', hour: 9, minute: 0 },
};

const scheduled = async (ctx, device) => (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;

/**
 * In Full auto, a terminal chat lists scheduled chats without a question, but creating, pausing,
 * resuming and deleting one each asks over the window with Allow once or Deny only, showing what the
 * scheduled chat does, when, its vaults and its mode. Deny changes nothing; Allow once runs the call.
 */
export async function agentChangeAlwaysAsks(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['mode-ask'] });
  const device = await ctx.launchDevice('sc20', { env: standIns.env, settings: { external_agent_mode: 'full_auto' } });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'sc20'), PASSWORD);
  const sessionId = await startTerminalChat(ctx, device);
  const started = await ctx.waitFor(() => terminalStarts(standIns).filter((e) => !processGone(e.pid)).at(-1) ?? null, { label: 'the stand-in runs in the terminal' });
  const call = (tool, args) => callFromTerminal(ctx, device, standIns, sessionId, tool, args);
  const answering = (tool, args, label) => askAndAnswer(device, () => call(tool, args), label, { timeoutMs: ASK_MS });

  const listed = await answering('scheduled_chat_list', {}, 'Deny');
  ctx.checkEqual([listed.question, listed.result.isError], [null, false], 'in Full auto listing scheduled chats asked nothing');
  ctx.check(listed.result.text.includes('"scheduled_chats": []') || listed.result.text.includes('"scheduled_chats":[]'), `the list is empty: ${listed.result.text.slice(0, 120)}`);

  const creating = call('scheduled_chat_create', NEW);
  const question = await waitForQuestion(device, { timeoutMs: ASK_MS });
  await ctx.shot(device, 'agent-sets-up-scheduled-chat-question');
  await answerQuestion(device, question, 'Deny');
  const denied = { question, result: await creating };
  const asked = denied.question?.request;
  ctx.checkEqual([asked?.kind, asked?.choices, asked?.agent_name], ['always_ask', ['once', 'deny'], 'Claude terminal chat'], 'creating one asked with Once or Deny only, in Full auto');
  ctx.checkEqual(asked?.detail.schedule, {
    action: 'create', current_name: null, name: 'Backup check', instructions: 'Check the backups on nas-01.', provider: 'claude', model: null, effort: null,
    approval_mode: 'full_auto', vaults: { kind: 'all' }, timing: { kind: 'daily', hour: 9, minute: 0 }, paused: false, changes: [],
  }, 'the question carries the scheduled chat as it would be made');
  for (const text of ['wants to set up the scheduled chat "Backup check".', 'Check the backups on nas-01.', 'Every open vault', 'Full auto: its runs act without asking', 'always asks, in every approval mode']) {
    ctx.check(denied.question.text.includes(text), `the question shows "${text}": ${denied.question.text.slice(0, 300)}`);
  }
  ctx.check(denied.result.isError && denied.result.text.includes('did not allow'), `Deny refused the call: ${denied.result.text.slice(0, 120)}`);
  ctx.checkEqual(await scheduled(ctx, device), [], 'Deny created nothing');
  ctx.step('in Full auto, creating a scheduled chat asked with Once or Deny only and showed it; Deny created nothing');

  const allowed = await answering('scheduled_chat_create', NEW, 'Allow once');
  ctx.check(allowed.question !== null && !allowed.result.isError, `Allow once created it: ${allowed.result.text.slice(0, 120)}`);
  const [made] = await scheduled(ctx, device);
  ctx.checkEqual([made?.name, made?.approvalMode, made?.reach, made?.paused], ['Backup check', 'full_auto', { kind: 'all' }, false], 'the scheduled chat has the setup the agent gave');

  const pausing = await answering('scheduled_chat_update', { scheduled_chat_id: made.id, paused: true }, 'Allow once');
  ctx.checkEqual([pausing.question?.request.kind, pausing.question?.request.detail.schedule?.action], ['always_ask', 'pause'], 'pausing it asked');
  ctx.checkEqual((await scheduled(ctx, device))[0].paused, true, 'Allow once paused it');
  const resuming = await answering('scheduled_chat_update', { scheduled_chat_id: made.id, paused: false }, 'Deny');
  ctx.checkEqual([resuming.question?.request.kind, resuming.question?.request.detail.schedule?.action, resuming.result.isError], ['always_ask', 'resume', true], 'resuming it asked, and Deny refused');
  ctx.checkEqual((await scheduled(ctx, device))[0].paused, true, 'it stayed paused');
  const changing = await answering('scheduled_chat_update', { scheduled_chat_id: made.id, approval_mode: 'ask' }, 'Deny');
  ctx.checkEqual([changing.question?.request.kind, changing.question?.request.detail.schedule?.changes], ['always_ask', ['approval_mode']], 'changing its mode asked, naming the part it changes');
  ctx.checkEqual((await scheduled(ctx, device))[0].approvalMode, 'full_auto', 'Deny left its mode');
  const effort = await answering('scheduled_chat_update', { scheduled_chat_id: made.id, effort: 'high' }, 'Deny');
  const effortAsked = effort.question?.request.detail.schedule;
  ctx.checkEqual([effort.question?.request.kind, effortAsked?.effort, effortAsked?.changes], ['always_ask', 'high', ['effort']], 'changing its effort asked, showing the effort it would get');
  ctx.check(effort.question?.text.includes('High effort'), `the question shows the effort: ${effort.question?.text.slice(0, 300)}`);
  ctx.checkEqual((await scheduled(ctx, device))[0].effort, null, 'Deny left its effort');
  ctx.step('pausing, resuming and changing its mode or effort each asked; only Allow once changed it');

  const keep = await answering('scheduled_chat_delete', { scheduled_chat_id: made.id }, 'Deny');
  ctx.checkEqual([keep.question?.request.kind, keep.question?.request.detail.target], ['always_ask', 'Backup check'], 'deleting it asked, naming it');
  ctx.checkEqual((await scheduled(ctx, device)).length, 1, 'Deny kept it');
  const gone = await answering('scheduled_chat_delete', { scheduled_chat_id: made.id }, 'Allow once');
  ctx.check(gone.question !== null && !gone.result.isError, `Allow once deleted it: ${gone.result.text.slice(0, 120)}`);
  ctx.checkEqual(await scheduled(ctx, device), [], 'it is gone');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('deleting it asked; only Allow once deleted it');

  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.clickText(device, 'Open as a normal chat', { exact: true });
  await ctx.waitFor(() => processGone(started.pid), { timeoutMs: 10_000, label: "the terminal chat's program ends" });
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the stand-in saw nothing unexpected');
}
