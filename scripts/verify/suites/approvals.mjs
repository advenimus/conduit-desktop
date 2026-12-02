// Questions an agent's action raises in the app, and the user's answers. An outside program is the
// agent; the answers are clicks in the app's own dialog.

import { askAndAnswer, pendingQuestions } from '../lib/approval-flows.mjs';
import { EXTERNAL_AGENT_NAME, connectExternalAgent } from '../lib/external-agents.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';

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
}

export default {
  id: 'approvals',
  title: 'Questions agents raise in the app',
  scenarios: [
    { id: 'question-answered', title: 'An outside program asks to see a secret; Deny and Allow once are answered in the app', needsBackend: false, run: questionAnswered },
    { id: 'secret-into-other-asset', title: 'Typing a secret into another asset asks first; Deny leaves it untyped; its own asset asks nothing', pending: 'needs the secret typing rule' },
    { id: 'external-first-answer', title: 'A question from an external agent pops up from Conduit and the first answer wins', pending: 'needs the external agent approval mode' },
  ],
};
