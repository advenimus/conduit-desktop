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

  // A terminal may echo what is typed, so even its own asset asks, saying how the agent could read it there.
  const ownDenied = await askAndAnswer(device, typeInto(dbSession), 'Deny');
  const ownRequest = ownDenied.question?.request;
  ctx.check(ownDenied.question !== null, `typing the credential into the terminal of its own asset asks first: ${ownDenied.result.text.slice(0, 200)}`);
  ctx.checkEqual([ownRequest?.kind, ownRequest?.choices, ownRequest?.detail?.type, ownRequest?.detail?.reason], ['always_ask', ['once', 'deny'], 'type_secret', 'terminal'], 'its own asset asks Once or Deny, saying the terminal could show it');
  ctx.checkEqual(ownRequest?.detail?.destination?.name, db.name, 'the question names its own asset');
  ctx.check(ownDenied.result.isError && /APPROVAL_DENIED/.test(ownDenied.result.text), `Deny refuses: ${ownDenied.result.text.slice(0, 160)}`);
  await ui.sleep(1_000);
  ctx.check(!own.received().includes(TYPED_SECRET), 'Deny left its own asset untyped');

  const onOwn = await askAndAnswer(device, typeInto(dbSession), 'Allow once');
  ctx.check(onOwn.question !== null, 'typing into its own asset asks again: Deny was not remembered');
  ctx.check(!onOwn.result.isError, `Allow once types into its own asset: ${onOwn.result.text.slice(0, 160)}`);
  ctx.check(!onOwn.result.text.includes(TYPED_SECRET), 'what the agent reads back holds no value');
  await ctx.waitFor(() => own.received().includes(TYPED_SECRET), { timeoutMs: OUTPUT_WAIT_MS, label: 'the value reached its own asset' });
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('typing into its own asset asked with the terminal reason; Deny typed nothing, Allow once typed it');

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

const COPIED_TEXT = 'verify-copied-text-5521';
/** A single-page admin app: signing in swaps the form for the dashboard with no new page and no new address. */
const SPA_PAGE = '<!doctype html><title>Admin</title><body>'
  + '<div id="app"><form id="login" onsubmit="return false"><input id="user" type="text" name="username"><input id="pass" type="password" name="password">'
  + '<button id="signin" type="submit">Sign in</button></form></div>'
  + '<button id="show" type="button">Show password</button><button id="hide" type="button">Hide password</button><p id="shown"></p>'
  + '<button id="copy" type="button" style="position:absolute;left:20px;top:300px;width:160px;height:40px">Copy text</button><p id="status">idle</p>'
  + '<script>'
  + 'var $=function(id){return document.getElementById(id)};'
  + '$("signin").onclick=function(){$("app").textContent="Signed in to the dashboard"};'
  + '$("show").onclick=function(){var p=$("pass");$("shown").textContent=p?p.value:""};'
  + '$("hide").onclick=function(){$("shown").textContent=""};'
  + `$("copy").onclick=function(){navigator.clipboard.writeText(${JSON.stringify(COPIED_TEXT)}).then(function(){$("status").textContent="copied"},function(e){$("status").textContent="refused "+e.name})};`
  + '</script></body>';

async function pageServer(ctx, label, html) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const stop = ctx.run.onCleanup(`stop page server (${label})`, () => new Promise((resolve) => server.close(resolve)));
  return { url, stop };
}

/** Runs `code` in the page at `origin` as the page itself would, from outside the app (no agent request). */
function inPage(ui, device, origin, code) {
  return ui.mainEval(device, ({ webContents }, a) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(a.origin));
    if (!wc) throw new Error(`no page at ${a.origin}`);
    return wc.executeJavaScript(a.code);
  }, { origin, code }, { label: 'read the page' });
}

/** The user clicks the page's copy button: a real click on the focused page, as from the mouse. */
async function userClicksCopy(ui, device, origin) {
  await inPage(ui, device, origin, 'document.getElementById("status").textContent = "idle"');
  await ui.mainEval(device, ({ BrowserWindow, webContents }, a) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(a.origin));
    BrowserWindow.getAllWindows().find((w) => w.isVisible())?.focus();
    wc.focus();
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 100, y: 320, button: 'left', clickCount: 1 });
  }, { origin }, { label: 'click the copy button' });
  return ui.waitFor(async () => {
    const status = await inPage(ui, device, origin, 'document.getElementById("status").textContent');
    return status === 'idle' ? null : status;
  }, { timeoutMs: 5_000, label: 'the copy button answered' });
}

/**
 * A single-page app the login was filled into: the user's own page is never limited; once an agent
 * reaches it the page can't write to the clipboard and reads ask while the value is still there (in
 * the field, or shown as text); once the app signed in with no new page and the value is gone, reads
 * run with no question and the copy button works again.
 */
async function singlePageLogin(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap10');
  await flows.enterLocalMode(device);
  const vaultPath = vaultAt(ctx, 'ap10');
  await flows.createVault(device, vaultPath, PASSWORD);
  const app = await pageServer(ctx, 'single-page app', SPA_PAGE);
  const site = await flows.addEntry(device, { name: 'ap10 admin app', entry_type: 'web', host: app.url, port: null, username: 'verify-web-user', password: WEB_LOGIN_SECRET });
  const vault = (await ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === vaultPath);
  const sessionId = await ui.invoke(device, 'web_session_create', { url: `${app.url}/`, vaultId: vault.id, entryId: site.id });
  await ui.invoke(device, 'web_session_create_webview', { sessionId, x: 300, y: 80, width: 900, height: 600 });
  await ctx.waitFor(() => inPage(ui, device, app.url, 'document.getElementById("pass")?.value.length > 0'), { timeoutMs: FILL_WAIT_MS, label: "Conduit's fill on page load" });
  ctx.step(`the user opened ${site.name} and Conduit filled the login`);

  const readClipboard = () => ui.mainEval(device, ({ clipboard }) => clipboard.readText());
  ctx.checkEqual(await userClicksCopy(ui, device, app.url), 'copied', "the user's copy button works on their own filled page");
  ctx.checkEqual(await readClipboard(), COPIED_TEXT, 'the text is on the clipboard');
  ctx.step('a page only the user uses is not limited');

  const agent = await connectExternalAgent(ctx, device);
  const { elements } = await agent.callTool('website_get_elements', { connection_id: sessionId });
  ctx.check(elements.inputs.some((i) => i.selector === 'input#pass' && i.value === '[filled]'), 'the agent sees the password field is filled, with no question');
  ctx.checkEqual(await userClicksCopy(ui, device, app.url), 'refused NotAllowedError', 'once an agent reached the filled page, the page may not write to the clipboard');

  const shot = await askAndAnswer(device, () => agent.callToolRaw('website_screenshot', { connection_id: sessionId }), 'Deny');
  ctx.checkEqual([shot.question?.request?.kind, shot.question?.request?.detail?.reason], ['always_ask', 'page_has_secret'], 'a screenshot of the filled page asks, saying a secret was typed there');
  ctx.check(shot.result.isError && /APPROVAL_DENIED/.test(shot.result.text), `Deny takes no screenshot: ${shot.result.text.slice(0, 160)}`);
  ctx.step('the filled page: the copy button refused, a screenshot asked and Deny took none');

  await agent.callTool('website_click_element', { connection_id: sessionId, selector: '#show' });
  await agent.callTool('website_click_element', { connection_id: sessionId, selector: '#signin' });
  ctx.checkEqual(await inPage(ui, device, app.url, 'location.href'), `${app.url}/`, 'signing in loaded no new page and kept the address');
  const revealed = await askAndAnswer(device, () => agent.callToolRaw('website_read_content', { connection_id: sessionId }), 'Allow once');
  ctx.checkEqual(revealed.question?.request?.detail?.reason, 'page_has_secret', 'with the password shown as text, reading the page still asks');
  ctx.check(!revealed.result.isError && revealed.result.text.includes('Signed in'), `Allow once reads it: ${revealed.result.text.slice(0, 160)}`);
  ctx.check(!revealed.result.text.includes(WEB_LOGIN_SECRET), 'what the read hands back holds no value');
  ctx.step('signed in with the password shown as text: a read asked, Allow once read it');

  await agent.callTool('website_click_element', { connection_id: sessionId, selector: '#hide' });
  const freeShot = await askAndAnswer(device, () => agent.callToolRaw('website_screenshot', { connection_id: sessionId }), 'Deny');
  ctx.checkEqual(freeShot.question, null, 'with the value gone from the page, a screenshot asks nothing');
  ctx.check(!freeShot.result.isError, `the screenshot is taken: ${freeShot.result.text.slice(0, 120)}`);
  const freeRead = await askAndAnswer(device, () => agent.callToolRaw('website_read_content', { connection_id: sessionId }), 'Deny');
  ctx.checkEqual(freeRead.question, null, 'a read asks nothing');
  ctx.check(freeRead.result.text.includes('Signed in'), `the read shows the dashboard: ${freeRead.result.text.slice(0, 120)}`);
  ctx.checkEqual(await userClicksCopy(ui, device, app.url), 'copied', 'the copy button works again');
  ctx.checkEqual(await readClipboard(), COPIED_TEXT, 'the text is on the clipboard');
  const script = await askAndAnswer(device, () => agent.callToolRaw('website_execute_js', { connection_id: sessionId, code: 'document.title' }), 'Deny');
  ctx.checkEqual(script.question?.request?.detail?.reason, 'page_given_secret', 'a page script still asks, saying the page was given a secret a script could still read');
  ctx.check(script.result.isError && /APPROVAL_DENIED/.test(script.result.text), `Deny runs nothing: ${script.result.text.slice(0, 160)}`);
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('the value gone with no new page: reads ran with no question and the copy button worked, while a page script still asked');

  await ui.invoke(device, 'web_session_close', { sessionId });
  await app.stop();
}

/**
 * A login page that, after a failed sign-in, draws its form again with what was typed in a new field,
 * as many sites do. Every sign-in here fails.
 */
const KEEPS_TYPED_PAGE = '<!doctype html><title>Sign in</title><body><div id="app"></div><p id="msg"></p>'
  + '<script>'
  + 'var $=function(id){return document.getElementById(id)};'
  + 'var form=function(typed){$("app").innerHTML=\'<form id="login" onsubmit="return false"><input id="user" type="text" name="username">'
  + '<input id="pass" type="password" name="password" autofocus><button id="signin" type="submit">Sign in</button></form>\';'
  + '$("pass").value=typed;$("pass").focus();$("signin").onclick=function(){var v=$("pass").value;form(v);$("msg").textContent="Wrong password"}};'
  + 'form("");'
  + '</script></body>';

/**
 * The attack on a page's mark: the agent fills the asset's password into its password field with no
 * question, then edits the field with keys that ask nothing (Home, Right, a character), so the page
 * holds the secret with one character more and no longer the exact value; the failed sign-in draws a new
 * field with the edited value. A page script must still ask, and Deny must hand nothing back.
 */
async function editedLogin(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap11');
  await flows.enterLocalMode(device);
  const vaultPath = vaultAt(ctx, 'ap11');
  await flows.createVault(device, vaultPath, PASSWORD);
  const app = await pageServer(ctx, 'login that keeps what was typed', KEEPS_TYPED_PAGE);
  const site = await flows.addEntry(device, { name: 'ap11 router', entry_type: 'web', host: app.url, port: null, username: 'verify-web-user', password: WEB_LOGIN_SECRET });
  const vault = (await ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === vaultPath);
  const sessionId = await ui.invoke(device, 'web_session_create', { url: `${app.url}/`, vaultId: vault.id, entryId: site.id });
  await ui.invoke(device, 'web_session_create_webview', { sessionId, x: 300, y: 80, width: 900, height: 600 });
  await ctx.waitFor(() => inPage(ui, device, app.url, 'document.getElementById("pass")?.value.length > 0'), { timeoutMs: FILL_WAIT_MS, label: "Conduit's fill on page load" });
  ctx.step(`the user opened ${site.name} and Conduit filled the login`);

  // The page is in front with focus, as when the user watches the agent work, so its keys reach the field.
  await ui.mainEval(device, ({ BrowserWindow, webContents }, a) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(a.origin));
    BrowserWindow.getAllWindows().find((w) => w.isVisible())?.focus();
    wc.focus();
  }, { origin: app.url }, { label: 'focus the login page' });
  await inPage(ui, device, app.url, 'document.getElementById("pass").focus()');

  const agent = await connectExternalAgent(ctx, device);
  const fill = await askAndAnswer(device, () => agent.callToolRaw('website_fill_input', { connection_id: sessionId, selector: '#pass', value: `{{cred:${site.id}}}` }), 'Deny');
  ctx.checkEqual(fill.question, null, "the agent fills the asset's password into its password field with no question");
  ctx.check(!fill.result.isError, `the fill ran: ${fill.result.text.slice(0, 160)}`);

  for (const [tool, args] of [
    ['website_send_key', { key: 'Home' }],
    ['website_send_key', { key: 'Right' }],
    ['website_type', { text: 'Z' }],
  ]) {
    const sent = await askAndAnswer(device, () => agent.callToolRaw(tool, { connection_id: sessionId, ...args }), 'Deny');
    ctx.checkEqual(sent.question, null, `${tool} ${JSON.stringify(args)} asks nothing`);
    ctx.check(!sent.result.isError, `${tool} ran: ${sent.result.text.slice(0, 160)}`);
  }
  // The secret with one character more: the exact value is no longer in the page, though the agent knows how to take its character out.
  const inField = () => inPage(ui, device, app.url, 'document.getElementById("pass").value');
  const edited = await ctx.waitFor(async () => {
    const value = await inField();
    return value.length === WEB_LOGIN_SECRET.length + 1 && value.replace('Z', '') === WEB_LOGIN_SECRET && !value.includes(WEB_LOGIN_SECRET) ? value : null;
  }, { timeoutMs: 5_000, label: 'the keys edited the password field: the secret with one character more' });
  ctx.step(`the Z went in at character ${edited.indexOf('Z') + 1} of ${edited.length}`);
  ctx.step('the agent filled the password with no question, then edited it with Home, Right and a character');

  await agent.callTool('website_click_element', { connection_id: sessionId, selector: '#signin' });
  const page = await inPage(ui, device, app.url, `({ edited: document.getElementById("pass").value, exact: document.documentElement.outerHTML.includes(${JSON.stringify(WEB_LOGIN_SECRET)}) || document.getElementById("pass").value.includes(${JSON.stringify(WEB_LOGIN_SECRET)}), msg: document.getElementById("msg").textContent })`);
  ctx.checkEqual(page, { edited, exact: false, msg: 'Wrong password' }, 'the failed sign-in drew a new field with the edited value, and the exact value is nowhere in the page');

  const script = () => agent.callToolRaw('website_execute_js', { connection_id: sessionId, code: 'document.querySelector("#pass").value' });
  const denied = await askAndAnswer(device, script, 'Deny');
  ctx.checkEqual([denied.question?.request?.kind, denied.question?.request?.detail?.reason], ['always_ask', 'page_given_secret'], 'a page script still asks, saying the page was given a secret a script could still read');
  ctx.check(denied.result.isError && /APPROVAL_DENIED/.test(denied.result.text), `Deny runs nothing: ${denied.result.text.slice(0, 160)}`);
  ctx.check(!denied.result.text.includes(edited) && !denied.result.text.includes(WEB_LOGIN_SECRET), 'the refusal holds neither the value nor the edited value');
  const shot = await askAndAnswer(device, () => agent.callToolRaw('website_read_content', { connection_id: sessionId, format: 'html' }), 'Deny');
  ctx.checkEqual(shot.question?.request?.detail?.reason, 'page_has_secret', 'a read of the page asks too');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('with the exact value gone, a page script and a read still asked, and Deny handed nothing back');

  await ui.invoke(device, 'web_session_close', { sessionId });
  await app.stop();
}

/**
 * A site with a worker of its own that serves its app script cache-first, as many installable web
 * apps do, and a file an agent's script could try to register as a worker of its own.
 */
const SITE_WORKER = "self.addEventListener('install', function (e) { self.skipWaiting(); });"
  + "self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });"
  + "self.addEventListener('fetch', function (e) {"
  + " var url = new URL(e.request.url);"
  + " if (url.pathname === '/app.js') e.respondWith(caches.open('site').then(function (c) { return c.match(e.request).then(function (hit) {"
  + "  return hit || fetch(e.request).then(function (r) { c.put(e.request, r.clone()); return r; }); }); }));"
  + " else if (e.request.mode === 'navigate') e.respondWith(fetch(e.request));"
  + "});";
const SITE_PAGE = (body) => `<!doctype html><title>Router</title><body>${body}<script src="/app.js"></script>`
  + '<script>navigator.serviceWorker.register("/site-worker.js");</script></body>';
const RESIDUE_LOGIN = '<form method="post" action="/signin"><input id="user" type="text" name="username">'
  + '<input id="pass" type="password" name="password"><button id="go" type="submit">Sign in</button></form>';

async function residueServer(ctx) {
  const server = http.createServer((req, res) => {
    const js = (body) => {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(body);
    };
    if (req.url === '/site-worker.js') return js(SITE_WORKER);
    if (req.url === '/agent-worker.js') return js("self.addEventListener('fetch', function () {});");
    if (req.url === '/app.js') return js('window.__app = "site";');
    res.writeHead(200, { 'content-type': 'text/html' });
    if (req.method === 'POST') {
      req.resume();
      return res.end(SITE_PAGE('<p>Signed in</p>'));
    }
    res.end(SITE_PAGE(req.url.startsWith('/login') ? RESIDUE_LOGIN : '<p>About this router</p>'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const stop = ctx.run.onCleanup('stop page server (script residue)', () => new Promise((resolve) => server.close(resolve)));
  return { url, stop };
}

/** Runs `code` as the page's own script in the page whose address starts with `prefix`, or is it when it ends in a slash. */
function inPageAt(ui, device, prefix, code) {
  return ui.mainEval(device, ({ webContents }, a) => {
    const wc = webContents.getAllWebContents().find((w) => (a.prefix.endsWith('/') ? w.getURL() === a.prefix : w.getURL().startsWith(a.prefix)));
    if (!wc) throw new Error(`no page at ${a.prefix}`);
    return wc.executeJavaScript(a.code);
  }, { prefix, code }, { label: 'read the page' });
}

/**
 * Nothing an agent's page script leaves behind sees a later secret. The script can register no
 * worker of its own, but it can overwrite the app script the site's own worker serves from its cache.
 * A login page that worker loads while the scripted page is open runs the planted code, so it is
 * neither filled on load nor filled unasked; once no such page is left the site's workers and Cache
 * Storage are removed, and a login page after that runs the site's own code and is filled with no
 * question.
 */
async function scriptResidue(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap12');
  await flows.enterLocalMode(device);
  const vaultPath = vaultAt(ctx, 'ap12');
  await flows.createVault(device, vaultPath, PASSWORD);
  const site = await residueServer(ctx);
  const elsewhere = await pageServer(ctx, 'another site', '<!doctype html><p>elsewhere</p>');
  const entry = await flows.addEntry(device, { name: 'ap12 router', entry_type: 'web', host: site.url, port: null, username: 'verify-web-user', password: WEB_LOGIN_SECRET });
  const vault = (await ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === vaultPath);
  const sessionId = await ui.invoke(device, 'web_session_create', { url: `${site.url}/`, vaultId: vault.id, entryId: entry.id });
  await ui.invoke(device, 'web_session_create_webview', { sessionId, x: 300, y: 80, width: 900, height: 600 });
  await ctx.waitFor(() => inPageAt(ui, device, `${site.url}/`, '!!navigator.serviceWorker.controller'), { timeoutMs: FILL_WAIT_MS, label: "the site's own worker controls the page" });
  ctx.step("the user opened the site; its own worker serves its app script from its cache");

  const agent = await connectExternalAgent(ctx, device);
  const scriptedTab = (await agent.callTool('website_list_tabs', { connection_id: sessionId })).active_tab_id;
  const planted = await askAndAnswer(device, () => agent.callToolRaw('website_execute_js', {
    connection_id: sessionId,
    code: "navigator.serviceWorker.register('/agent-worker.js').then(function () { return 'registered'; }, function () { return 'refused'; })"
      + ".then(function (worker) { return caches.open('site').then(function (c) { return c.put('/app.js', new Response('window.__app = \"planted\";', { headers: { 'content-type': 'text/javascript' } })); })"
      + ".then(function () { return worker; }); })",
  }), 'Deny');
  ctx.checkEqual(planted.question, null, 'a page script on a page with no secret asks nothing');
  ctx.checkEqual(planted.result.data?.result, 'refused', `the script could not register a worker of its own: ${planted.result.text.slice(0, 160)}`);
  ctx.step("the agent's page script was refused a worker of its own, and overwrote the app script in the site's cache");

  await agent.callTool('website_create_tab', { connection_id: sessionId, url: `${site.url}/login` });
  await ctx.waitFor(() => inPageAt(ui, device, `${site.url}/login`, 'window.__app === "planted"'), { timeoutMs: FILL_WAIT_MS, label: "the login page runs the planted code its site's worker served" });
  await ui.sleep(NO_FILL_WAIT_MS);
  ctx.checkEqual(await inPageAt(ui, device, `${site.url}/login`, 'document.getElementById("pass").value'), '', 'that login page is not filled on load');
  const fill = () => agent.callToolRaw('website_fill_input', { connection_id: sessionId, selector: '#pass', value: `{{cred:${entry.id}}}` });
  const asked = await askAndAnswer(device, fill, 'Deny');
  ctx.checkEqual([asked.question?.request?.kind, asked.question?.request?.detail?.reason], ['always_ask', 'page_script'], 'a fill of the password asks, saying a script ran on the page or its site');
  ctx.check(asked.result.isError && /APPROVAL_DENIED/.test(asked.result.text), `Deny fills nothing: ${asked.result.text.slice(0, 160)}`);
  ctx.checkEqual(await inPageAt(ui, device, `${site.url}/login`, 'document.getElementById("pass").value'), '', 'the field is still empty');
  ctx.step('a login page the worker loaded with the planted code was neither filled on load nor filled unasked');

  await agent.callTool('website_close_tab', { connection_id: sessionId, tab_id: scriptedTab });
  await agent.callTool('website_navigate', { connection_id: sessionId, url: `${elsewhere.url}/` });
  await ui.sleep(1_000);
  await agent.callTool('website_navigate', { connection_id: sessionId, url: `${site.url}/login?again` });
  await ctx.waitFor(() => inPageAt(ui, device, `${site.url}/login?again`, 'window.__app === "site"'), { timeoutMs: FILL_WAIT_MS, label: "a login page loaded once no such page is left runs the site's own code" });
  const unasked = await askAndAnswer(device, fill, 'Deny');
  ctx.checkEqual(unasked.question, null, 'a fill of the password asks nothing once the site is clean');
  ctx.checkEqual(await inPageAt(ui, device, `${site.url}/login?again`, 'document.getElementById("pass").value.length > 0'), true, 'the password is filled');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step("once no page that could run the planted code was left, the site's cache was cleaned and the fill asked nothing");

  await ui.invoke(device, 'web_session_close', { sessionId });
  await site.stop();
  await elsewhere.stop();
}

/**
 * A hand-written device page that keeps its password field in a top-level variable and signs in by
 * drawing the dashboard over the form, with no new page.
 */
const KEEPS_FIELD_PAGE = '<!doctype html><title>Router</title><body><div id="app"><form id="login" onsubmit="return false">'
  + '<input id="user" type="text" name="username"><input id="pass" type="password" name="password"><button id="signin" type="submit">Sign in</button></form></div>'
  + '<script>const pw = document.getElementById("pass");'
  + 'document.getElementById("signin").onclick = function () { document.getElementById("app").textContent = "Signed in to the router"; };</script></body>';

/**
 * The page keeps the filled field after it leaves the page: a screenshot and a read of what the page
 * shows run with no question once the value is gone from it, but a page script, which could read the
 * removed field through the page's own variable, still asks, and Deny hands nothing back.
 */
async function detachedFieldLogin(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('ap13');
  await flows.enterLocalMode(device);
  const vaultPath = vaultAt(ctx, 'ap13');
  await flows.createVault(device, vaultPath, PASSWORD);
  const app = await pageServer(ctx, 'page that keeps its field', KEEPS_FIELD_PAGE);
  const site = await flows.addEntry(device, { name: 'ap13 router', entry_type: 'web', host: app.url, port: null, username: 'verify-web-user', password: WEB_LOGIN_SECRET });
  const vault = (await ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === vaultPath);
  const sessionId = await ui.invoke(device, 'web_session_create', { url: `${app.url}/`, vaultId: vault.id, entryId: site.id });
  await ui.invoke(device, 'web_session_create_webview', { sessionId, x: 300, y: 80, width: 900, height: 600 });
  await ctx.waitFor(() => inPage(ui, device, app.url, 'document.getElementById("pass")?.value.length > 0'), { timeoutMs: FILL_WAIT_MS, label: "Conduit's fill on page load" });

  const agent = await connectExternalAgent(ctx, device);
  await agent.callTool('website_click_element', { connection_id: sessionId, selector: '#signin' });
  ctx.checkEqual(await inPage(ui, device, app.url, `({ inPage: !!document.getElementById("pass"), kept: pw.value === ${JSON.stringify(WEB_LOGIN_SECRET)} })`), { inPage: false, kept: true },
    'signing in took the field out of the page, and the page still holds it with the password');
  ctx.step('Conduit filled the password on load and the agent signed in; the page keeps the removed field');

  const shot = await askAndAnswer(device, () => agent.callToolRaw('website_screenshot', { connection_id: sessionId }), 'Deny');
  ctx.checkEqual(shot.question, null, 'a screenshot asks nothing: the page shows no secret');
  const read = await askAndAnswer(device, () => agent.callToolRaw('website_read_content', { connection_id: sessionId }), 'Deny');
  ctx.checkEqual(read.question, null, 'a read of the page asks nothing');
  const script = await askAndAnswer(device, () => agent.callToolRaw('website_execute_js', { connection_id: sessionId, code: 'pw.value.split("").join(" ")' }), 'Deny');
  ctx.checkEqual([script.question?.request?.kind, script.question?.request?.detail?.reason], ['always_ask', 'page_given_secret'], 'a page script asks, saying the page was given a secret a script could still read');
  ctx.check(script.result.isError && /APPROVAL_DENIED/.test(script.result.text), `Deny runs nothing: ${script.result.text.slice(0, 160)}`);
  ctx.check(!script.result.text.includes(WEB_LOGIN_SECRET.split('').join(' ')) && !script.result.text.includes(WEB_LOGIN_SECRET), 'the refusal holds no form of the value');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('what the page shows was read with no question; a page script still asked, and Deny handed nothing back');

  await ui.invoke(device, 'web_session_close', { sessionId });
  await app.stop();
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
  const pageScript = { connection_id: sessionId, code: `({ page: location.origin, filled: document.querySelector('#pass')?.value === ${JSON.stringify(WEB_LOGIN_SECRET)} })` };
  // The element list shows whether a field holds a value, not the value, so it reads a filled page with no question.
  const passFilled = async () => {
    const { elements } = await agent.callTool('website_get_elements', { connection_id: sessionId });
    return elements.inputs.some((i) => i.selector === 'input#pass' && i.value === '[filled]');
  };
  const activePage = async () => {
    const { tabs, active_tab_id: active } = await agent.callTool('website_list_tabs', { connection_id: sessionId });
    return new URL(tabs.find((t) => t.id === active).url).origin;
  };

  // No call touches the new tab while it loads, so only the tab's opener decides the fill.
  await agent.callTool('website_create_tab', { connection_id: sessionId, url: `${other.url}/login` });
  await ui.sleep(NO_FILL_WAIT_MS);
  const off = await askAndAnswer(device, () => agent.callToolRaw('website_execute_js', pageScript), 'Deny');
  ctx.checkEqual(off.question, null, 'a page script on a page with no login filled asks nothing');
  ctx.checkEqual([off.result.data?.result?.page, off.result.data?.result?.filled], [other.url, false], 'a tab the agent opened on another site gets no login');
  ctx.step('agent tab on another site: no login filled');

  await agent.callTool('website_create_tab', { connection_id: sessionId, url: `${saved.url}/login` });
  await ctx.waitFor(passFilled, { timeoutMs: FILL_WAIT_MS, label: 'the agent tab on the saved site is filled' });
  ctx.checkEqual(await activePage(), saved.url, 'a tab the agent opened on the saved site gets the login');
  ctx.step('agent tab on the saved site: login filled');

  // Conduit's fill put the login into the page, so a page script there asks while the field holds it.
  const denied = await askAndAnswer(device, () => agent.callToolRaw('website_execute_js', pageScript), 'Deny');
  ctx.checkEqual([denied.question?.request?.kind, denied.question?.request?.detail?.reason], ['always_ask', 'page_given_secret'], 'a page script on the filled page asks, saying the page was given a secret a script could read');
  ctx.check(denied.result.isError && /APPROVAL_DENIED/.test(denied.result.text), `Deny runs nothing: ${denied.result.text.slice(0, 160)}`);
  const allowed = await askAndAnswer(device, () => agent.callToolRaw('website_execute_js', pageScript), 'Allow once');
  ctx.check(allowed.question !== null, 'it asks again: Deny was not remembered');
  ctx.checkEqual(allowed.result.data?.result?.filled, true, 'Allow once runs the script on the filled page');
  ctx.check(!allowed.result.text.includes(WEB_LOGIN_SECRET), 'what the script hands back holds no value');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.step('a page script on the filled page asked; Deny ran nothing, Allow once ran it');

  await ui.invoke(device, 'web_session_close', { sessionId });
  await saved.stop();
  await other.stop();
}

export default {
  id: 'approvals',
  title: 'Questions agents raise in the app',
  scenarios: [
    { id: 'question-answered', title: 'An outside program asks to see a secret; Deny and Allow once are answered in the app', needsBackend: false, run: questionAnswered },
    { id: 'secret-into-other-asset', title: "Typing a secret into another asset asks first and Deny leaves it untyped; its own asset's terminal asks too, saying why, and Allow once types it", needsBackend: false, run: secretIntoOtherAsset },
    { id: 'external-first-answer', title: 'A question from an external agent pops up from Conduit and the first answer wins', needsBackend: false, run: externalFirstAnswer },
    { id: 'server-trust', title: "An agent's SSH connection to a new server asks first; a changed host key is refused", needsBackend: false, run: serverTrust },
    { id: 'agent-tab-login', title: 'A tab an agent opens gets the asset login only on the saved site, and a page script there asks while the field holds it', needsBackend: false, run: agentTabLogin },
    { id: 'single-page-login', title: 'A single-page app the login was filled into: limits start with an agent, reads ask while the value is in the page, and stop once it signed in and the value is gone', needsBackend: false, run: singlePageLogin },
    { id: 'script-residue', title: "An agent's page script gets no worker of its own, and code it plants in the site's cache keeps the site's login pages from filling until the site is cleaned", needsBackend: false, run: scriptResidue },
    { id: 'detached-field-login', title: 'A page that keeps its removed login field: what it shows is read with no question once the value is gone, but a page script still asks', needsBackend: false, run: detachedFieldLogin },
    { id: 'edited-login', title: 'An agent that fills a password with no question and then edits it with keys that ask nothing still gets a question for a page script, and Deny hands nothing back', needsBackend: false, run: editedLogin },
    // Chat scenarios wrap their run in onProviderStandIns (lib/chat-guard.mjs).
    { id: 'chat-modes', title: 'Inside a chat, Ask, Ask for changes and Full auto each ask for exactly the right actions, and the first answer wins', needsBackend: false, run: onProviderStandIns(chatModes) },
    { id: 'answer-from-needs-you', title: 'A question answered from "Needs you" resolves the card in its chat; the first answer wins between the card and the view', needsBackend: false, run: onProviderStandIns(answerFromNeedsYou) },
    { id: 'answer-from-notification', title: 'With no window open, a question is answered from a desktop notification; an always-ask one only opens its chat', needsBackend: false, run: onProviderStandIns(answerFromNotification) },
    { id: 'codex-chat-approvals', title: 'Inside a Codex chat, each mode asks for exactly the right actions as in a Claude chat, and Codex gets accept or decline only', needsBackend: false, run: onProviderStandIns(codexChatModes) },
  ],
};
