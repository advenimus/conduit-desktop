// Questions an agent's action raises in the app, and the user's answers. An outside program is the
// agent; the answers are clicks in the app's own dialog.

import http from 'node:http';
import { QUESTION_DIALOG, answerQuestion, askAndAnswer, pendingQuestions, waitForQuestion } from '../lib/approval-flows.mjs';
import { EXTERNAL_AGENT_NAME, connectExternalAgent } from '../lib/external-agents.mjs';
import { startRecordingSsh } from '../lib/recording-ssh.mjs';
import { trustServer } from '../lib/known-hosts.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { chatModes, codexChatModes } from '../lib/chat-modes-scenario.mjs';
import { answerFromNeedsYou } from '../lib/needs-you-scenario.mjs';
import { answerFromNotification } from '../lib/tray-chat-scenario.mjs';
import { agentActivity } from '../lib/agent-activity.mjs';

const PASSWORD = 'verify-approvals-password-1';
const SECRET = 'verify-approvals-secret-3318';
// credential_read allows a burst of 2, then one call every 6 s (mcp/src/rate-limiter.ts).
const CREDENTIAL_READ_GAP_MS = 6_500;

async function questionAnswered(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap1');
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ap1'), PASSWORD);
  const cred = await flows.addEntry(device, { name: 'ap1 admin login', entry_type: 'credential', host: null, port: null, username: 'admin', password: SECRET });
  const agent = await connectExternalAgent(ctx, device);

  const plain = await askAndAnswer(device, () => agent.callToolRaw('credential_read', { credential_id: cred.id }), 'Deny');
  ctx.checkEqual(plain.question, null, 'reading a credential without its value asks nothing');
  ctx.check(!plain.result.isError && !plain.result.text.includes(SECRET), `credential_read gives a ref, not the value: ${plain.result.text.slice(0, 200)}`);

  const reveal = (purpose) => () => agent.callToolRaw('credential_read', { credential_id: cred.id, reveal: true, purpose });
  const denied = await askAndAnswer(device, reveal('verify deny'), 'Deny');
  ctx.check(denied.question !== null, 'asking for the value shows a question in the app');
  ctx.checkEqual([denied.question.request.agent_name, denied.question.request.detail.target_name], [EXTERNAL_AGENT_NAME, cred.name], 'the question names the outside program and the credential');
  ctx.checkEqual([denied.question.request.kind, denied.question.request.choices], ['always_ask', ['once', 'deny']], 'a reveal is always-ask: Once or Deny only');
  ctx.check(!!denied.question.request.vault?.name && denied.question.text.includes(denied.question.request.vault.name), `the question names the vault: ${denied.question.text.slice(0, 200)}`);
  ctx.check(denied.question.text.includes('verify deny'), `the dialog shows the agent's reason: ${denied.question.text.slice(0, 200)}`);
  ctx.check(denied.result.isError && /APPROVAL_DENIED/.test(denied.result.text), `Deny refuses: ${denied.result.text.slice(0, 160)}`);
  ctx.check(!denied.result.text.includes(SECRET), 'the refusal holds no value');
  ctx.step('Deny answered in the app; the agent got APPROVAL_DENIED');

  await ui.sleep(CREDENTIAL_READ_GAP_MS);
  const allowed = await askAndAnswer(device, reveal('verify allow'), 'Allow once');
  ctx.check(allowed.question !== null, 'the second request asks again');
  ctx.checkEqual([allowed.result.isError, allowed.result.data?.password], [false, SECRET], 'Allow once returns the value');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('Allow once answered in the app; the agent got the value; nothing left waiting');

  const reveals = (await agentActivity(device, { kind: 'secret', asked: true })).page.items.filter((r) => r.tool === 'credential_read');
  const window = { via: 'window', phone: null, verified: false };
  ctx.checkEqual(
    reveals.map((r) => [r.outcome, r.approval, r.asked?.about, r.answered_by]),
    [['allowed', 'once', 'reveal', window], ['denied', 'denied', 'reveal', window]],
    'Agent activity says each reveal asked, why, and that the answer came from the window',
  );
  ctx.step('Agent activity names the question and the window that answered it');
}

const TYPED_SECRET = 'verify-typed-secret-5527';
const OUTPUT_WAIT_MS = 10_000;

async function sshServer(ctx, label, opts = {}) {
  const server = await startRecordingSsh(opts);
  const stop = ctx.run.onCleanup(`stop recording SSH server (${label})`, () => server.close());
  return { ...server, stop };
}

async function secretIntoOtherAsset(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap2');
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ap2'), PASSWORD);
  const own = await sshServer(ctx, 'own asset');
  const other = await sshServer(ctx, 'other asset');
  own.trustOn(device);
  other.trustOn(device);
  const login = await flows.addEntry(device, { name: 'ap2 db login', entry_type: 'credential', host: null, port: null, username: 'svc', password: TYPED_SECRET });
  const db = await flows.addEntry(device, { name: 'ap2 db-01', host: '127.0.0.1', port: own.port, credential_id: login.id });
  const web = await flows.addEntry(device, { name: 'ap2 web-01', host: '127.0.0.1', port: other.port, username: 'deploy', password: 'verify-web-01-own-login' });
  const agent = await connectExternalAgent(ctx, device);

  const { id: dbSession } = await agent.callTool('connection_open_entry', { entry_id: db.id });
  const { id: webSession } = await agent.callTool('connection_open_entry', { entry_id: web.id });
  ctx.step(`agent opened ${db.name} and ${web.name} on two local SSH servers`);

  const ref = `{{cred:${login.id}}}`;
  const typeInto = (connection_id) => () => agent.callToolRaw('terminal_send_keys', { connection_id, keys: `${ref}\\n`, wait_ms: 300 });

  const off = await askAndAnswer(device, typeInto(webSession), 'Deny');
  ctx.check(off.question !== null, `typing the credential into another asset asks first: ${off.result.text.slice(0, 200)}`);
  const request = off.question?.request;
  ctx.checkEqual([request?.kind, request?.choices, request?.detail?.type], ['always_ask', ['once', 'deny'], 'type_secret'], 'an off-asset secret is always-ask: Once or Deny only');
  ctx.checkEqual([request?.agent_name, request?.detail?.destination?.name, request?.detail?.secrets?.map((s) => s.target_name)], [EXTERNAL_AGENT_NAME, web.name, [login.name]], 'the question names the agent, the destination and the secret');
  ctx.check(!!off.question && off.question.text.includes(web.name) && off.question.text.includes(login.name), `the dialog shows where and what: ${off.question?.text.slice(0, 240)}`);
  ctx.check(!JSON.stringify(request ?? {}).includes(TYPED_SECRET) && !(off.question?.text ?? '').includes(TYPED_SECRET), 'the question holds no value');
  ctx.check(off.result.isError && /APPROVAL_DENIED/.test(off.result.text), `Deny refuses: ${off.result.text.slice(0, 160)}`);
  ctx.check(!off.result.text.includes(TYPED_SECRET), 'the refusal holds no value');
  await ui.sleep(1_000);
  ctx.check(!other.received().includes(TYPED_SECRET), 'Deny left the other asset untyped');
  ctx.step('typing into another asset asked; Deny typed nothing there');

  const onOwn = await askAndAnswer(device, typeInto(dbSession), 'Deny');
  ctx.checkEqual(onOwn.question, null, 'typing the credential into the asset that signs in with it asks nothing');
  ctx.check(!onOwn.result.isError, `typing into its own asset succeeds: ${onOwn.result.text.slice(0, 160)}`);
  ctx.check(!onOwn.result.text.includes(TYPED_SECRET), 'what the agent reads back holds no value');
  await ctx.waitFor(() => own.received().includes(TYPED_SECRET), { timeoutMs: OUTPUT_WAIT_MS, label: 'the value reached its own asset' });
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('typing into its own asset asked nothing and the value arrived');

  for (const id of [dbSession, webSession]) await agent.callToolRaw('connection_close', { connection_id: id });
  await own.stop();
  await other.stop();
}

const TRUST_PW = 'verify-trust-login-6614';

/** An agent's SSH connection to a server not trusted yet asks the user; a changed host key is refused without asking. */
async function serverTrust(ctx) {
  const { flows } = ctx;
  const device = await ctx.launchDevice('ap9');
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ap9'), PASSWORD);
  const fresh = await sshServer(ctx, 'untrusted server', { passwordOnly: true });
  const changed = await sshServer(ctx, 'changed server', { passwordOnly: true });
  trustServer(device, { port: changed.port, fingerprint: 'SHA256:an-older-key-of-this-server', description: 'ecdsa-sha2-nistp256' });
  const freshAsset = await flows.addEntry(device, { name: 'ap9 new-host', host: '127.0.0.1', port: fresh.port, username: 'svc', password: TRUST_PW });
  const changedAsset = await flows.addEntry(device, { name: 'ap9 changed-host', host: '127.0.0.1', port: changed.port, username: 'svc', password: TRUST_PW });
  const agent = await connectExternalAgent(ctx, device);
  const open = (entry) => () => agent.callToolRaw('connection_open_entry', { entry_id: entry.id });

  const denied = await askAndAnswer(device, open(freshAsset), 'Deny');
  const request = denied.question?.request;
  ctx.checkEqual([request?.kind, request?.choices, request?.detail?.tool, request?.detail?.target], ['always_ask', ['once', 'deny'], 'connection_open_entry', freshAsset.name], 'a server not trusted yet is an always-ask question naming the asset');
  ctx.check(!!denied.question && denied.question.text.includes(fresh.fingerprint), `the dialog shows the host key fingerprint: ${denied.question?.text.slice(0, 300)}`);
  ctx.check(denied.result.isError && /did not trust the host key/.test(denied.result.text), `Deny refuses the connection: ${denied.result.text.slice(0, 200)}`);
  ctx.checkEqual(fresh.logins(), [], 'the untrusted server got no login');
  ctx.step('an agent opening an SSH asset on a new server asked first; Deny sent no password');

  const allowed = await askAndAnswer(device, open(freshAsset), 'Allow once');
  ctx.check(allowed.question !== null && !allowed.result.isError, `Allow once connects: ${allowed.result.text.slice(0, 200)}`);
  ctx.checkEqual(fresh.logins().map((l) => l.password === TRUST_PW), [true], 'the server got the login after the user allowed it');
  const again = await askAndAnswer(device, open(freshAsset), 'Deny');
  ctx.checkEqual(again.question, null, 'the allowed host key is trusted on this device: opening again asks nothing');
  ctx.step('Allow once trusted the host key and connected; a second open asked nothing');

  const refused = await askAndAnswer(device, open(changedAsset), 'Allow once');
  ctx.checkEqual(refused.question, null, 'a changed host key is not asked about');
  ctx.check(refused.result.isError && /not the one trusted on this device/.test(refused.result.text), `a changed host key is refused: ${refused.result.text.slice(0, 200)}`);
  ctx.checkEqual(changed.logins(), [], 'the server with the changed key got no login');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('an agent opening an SSH asset whose host key changed was refused without a question');

  await fresh.stop();
  await changed.stop();
}

const DENY_NOTE = 'not on this machine';

/** Starts an agent's call without waiting for it; the result is read later. */
function started(call) {
  const running = Promise.resolve().then(call);
  running.catch(() => {});
  return running;
}

async function externalFirstAnswer(ctx) {
  const { flows, ui } = ctx;
  // The app's own start: Ask for changes.
  const device = await ctx.launchDevice('ap3', { settings: { external_agent_mode: undefined } });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ap3'), PASSWORD);
  const agent = await connectExternalAgent(ctx, device);

  const look = await askAndAnswer(device, () => agent.callToolRaw('connection_list', {}), 'Deny');
  ctx.checkEqual([look.question, look.result.isError], [null, false], 'a Look call from an external agent asks nothing in Ask for changes');

  const denied = started(() => agent.callToolRaw('local_shell_create', {}));
  const question = await waitForQuestion(device, { match: (r) => r.detail?.type === 'tool_call' });
  const { request } = question;
  ctx.checkEqual([request.kind, request.choices, request.agent_name], ['normal', ['once', 'deny'], EXTERNAL_AGENT_NAME], 'an Act call asks: Once or Deny, naming the agent (no chat, so no "This asset in this chat")');
  ctx.checkEqual([request.detail.tool, request.detail.tool_class], ['local_shell_create', 'act'], 'the question names the tool and its class');
  ctx.check(question.text.includes(request.vault.name) && question.text.includes('local_shell_create'), `Conduit's own dialog shows the tool and the vault: ${question.text.slice(0, 240)}`);
  ctx.step(`the external agent's question popped up in "${QUESTION_DIALOG}"`);

  await ui.typeInto(device, '[role=dialog] input', DENY_NOTE);
  await answerQuestion(device, question, 'Deny');
  const late = await ui.invokeResult(device, 'approval_respond', { request_id: request.request_id, choice: 'once' });
  ctx.check(!late.ok, `a second answer to the same question is refused: ${JSON.stringify(late).slice(0, 160)}`);
  const result = await denied;
  ctx.check(result.isError && /APPROVAL_DENIED/.test(result.text) && result.text.includes(DENY_NOTE), `the first answer won: the agent got Deny with the note: ${result.text.slice(0, 240)}`);
  const shells = (await agent.callTool('connection_list', {})).connections.filter((c) => c.connection_type === 'local_shell');
  ctx.checkEqual(shells.length, 0, 'Deny opened nothing');
  ctx.step('Deny with a note answered first; a later Allow once was refused; the agent read the note');

  const allowed = await askAndAnswer(device, () => agent.callToolRaw('local_shell_create', {}), 'Allow once');
  ctx.check(allowed.question !== null && !allowed.result.isError, `Allow once lets the call run: ${allowed.result.text.slice(0, 160)}`);
  ctx.step('Allow once answered; the shell opened');

  const leaving = await connectExternalAgent(ctx, device, { name: 'verify-leaving-agent' });
  void started(() => leaving.callToolRaw('local_shell_create', {}));
  const left = await waitForQuestion(device, { match: (r) => r.agent_name === 'verify-leaving-agent' });
  await leaving.close();
  await ctx.waitFor(async () => !(await pendingQuestions(device)).some((r) => r.request_id === left.request.request_id), {
    timeoutMs: 15_000,
    label: 'the question of an agent that disconnected is taken down',
  });
  const after = (await agent.callTool('connection_list', {})).connections.filter((c) => c.connection_type === 'local_shell');
  ctx.checkEqual(after.length, 1, 'the agent that left opened nothing');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('an agent that disconnected while asking: its question went away and nothing ran');
}

const WEB_LOGIN_SECRET = 'verify-web-login-7730';
const LOGIN_PAGE = '<!doctype html><title>Sign in</title><form><input id="user" type="text" name="username"><input id="pass" type="password" name="password"><button type="submit">Sign in</button></form>';
const FILL_WAIT_MS = 15_000;
const NO_FILL_WAIT_MS = 4_000;

async function loginPageServer(ctx, label) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(LOGIN_PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const stop = ctx.run.onCleanup(`stop login page server (${label})`, () => new Promise((resolve) => server.close(resolve)));
  return { url, stop };
}

async function agentTabLogin(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap4');
  await flows.enterLocalMode(device);
  const vaultPath = vaultAt(ctx, 'ap4');
  await flows.createVault(device, vaultPath, PASSWORD);
  const saved = await loginPageServer(ctx, 'saved site');
  const other = await loginPageServer(ctx, 'other site');
  const site = await flows.addEntry(device, { name: 'ap4 admin site', entry_type: 'web', host: saved.url, port: null, username: 'verify-web-user', password: WEB_LOGIN_SECRET });

  const vault = (await ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === vaultPath);
  ctx.check(!!vault, 'the vault just created is listed open');
  const sessionId = await ui.invoke(device, 'web_session_create', { url: `${saved.url}/login`, vaultId: vault.id, entryId: site.id });
  await ui.invoke(device, 'web_session_create_webview', { sessionId, x: 300, y: 80, width: 900, height: 600 });
  ctx.step(`the user opened ${site.name} (${saved.url})`);

  const agent = await connectExternalAgent(ctx, device);
  const pageState = async () => (await agent.callTool('website_execute_js', {
    connection_id: sessionId,
    code: `({ loaded: document.readyState === 'complete' && !!document.querySelector('#pass'), page: location.origin, filled: document.querySelector('#pass')?.value === ${JSON.stringify(WEB_LOGIN_SECRET)} })`,
  })).result;

  // No call touches the new tab while it loads, so only the tab's opener decides the fill.
  await agent.callTool('website_create_tab', { connection_id: sessionId, url: `${other.url}/login` });
  await ui.sleep(NO_FILL_WAIT_MS);
  const off = await pageState();
  ctx.checkEqual([off.loaded, off.page, off.filled], [true, other.url, false], 'a tab the agent opened on another site gets no login');
  ctx.step('agent tab on another site: no login filled');

  await agent.callTool('website_create_tab', { connection_id: sessionId, url: `${saved.url}/login` });
  await ctx.waitFor(async () => (await pageState())?.filled, { timeoutMs: FILL_WAIT_MS, label: 'the agent tab on the saved site is filled' });
  ctx.checkEqual((await pageState()).page, saved.url, 'a tab the agent opened on the saved site gets the login');
  ctx.step('agent tab on the saved site: login filled');

  await ui.invoke(device, 'web_session_close', { sessionId });
  await saved.stop();
  await other.stop();
}

export default {
  id: 'approvals',
  title: 'Questions agents raise in the app',
  scenarios: [
    { id: 'question-answered', title: 'An outside program asks to see a secret; Deny and Allow once are answered in the app', needsBackend: false, run: questionAnswered },
    { id: 'secret-into-other-asset', title: 'Typing a secret into another asset asks first; Deny leaves it untyped; its own asset asks nothing', needsBackend: false, run: secretIntoOtherAsset },
    { id: 'external-first-answer', title: 'A question from an external agent pops up from Conduit and the first answer wins', needsBackend: false, run: externalFirstAnswer },
    { id: 'server-trust', title: "An agent's SSH connection to a new server asks first; a changed host key is refused", needsBackend: false, run: serverTrust },
    { id: 'agent-tab-login', title: 'A tab an agent opens gets the asset login only on the saved site', needsBackend: false, run: agentTabLogin },
    // Chat scenarios wrap their run in onProviderStandIns (lib/chat-guard.mjs).
    { id: 'chat-modes', title: 'Inside a chat, Ask, Ask for changes and Full auto each ask for exactly the right actions, and the first answer wins', needsBackend: false, run: onProviderStandIns(chatModes) },
    { id: 'answer-from-needs-you', title: 'A question answered from "Needs you" resolves the card in its chat; the first answer wins between the card and the view', needsBackend: false, run: onProviderStandIns(answerFromNeedsYou) },
    { id: 'answer-from-notification', title: 'With no window open, a question is answered from a desktop notification; an always-ask one only opens its chat', needsBackend: false, run: onProviderStandIns(answerFromNotification) },
    { id: 'codex-chat-approvals', title: 'Inside a Codex chat, each mode asks for exactly the right actions as in a Claude chat, and Codex gets accept or decline only', needsBackend: false, run: onProviderStandIns(codexChatModes) },
  ],
};
