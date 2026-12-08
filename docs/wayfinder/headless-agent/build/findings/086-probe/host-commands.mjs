// PUSH SPIKE (throwaway): the host driver's commands (see host-driver.mjs).
import fs from 'node:fs';
import path from 'node:path';

const lib = async (env, name) => import(`${env.harness}/lib/${name}.mjs`);

export const commands = {
  async reset(env) {
    const { closePairDialog } = await lib(env, 'pairing-flows');
    const { cancelSettings } = await lib(env, 'settings-flows');
    for (const label of ['Cancel', 'Done', 'Close']) await closePairDialog(env.device, label).catch(() => {});
    await cancelSettings(env.device).catch(() => {});
    env.log('dialogs closed');
  },
  async qr(env) {
    const { showPairingCode } = await lib(env, 'pairing-flows');
    const qr = await showPairingCode(env.device);
    fs.writeFileSync(path.join(env.dir, 'qr.txt'), qr, { mode: 0o600 });
    env.log('QR written');
  },
  async confirm(env) {
    const { waitForPairPhase, answerAtHost, closePairDialog } = await lib(env, 'pairing-flows');
    const { cancelSettings } = await lib(env, 'settings-flows');
    const shown = await waitForPairPhase(env.device, 'comparing', { timeoutMs: 280_000 });
    env.log(`host shows code ${shown.code}`);
    await answerAtHost(env.device, true);
    await waitForPairPhase(env.device, 'paired', { timeoutMs: 60_000 });
    await closePairDialog(env.device, 'Done');
    await cancelSettings(env.device);
    env.state.paired = true;
    env.log('paired');
  },
  async ask(env) {
    const { pendingQuestions } = await lib(env, 'approval-flows');
    const before = new Set((await pendingQuestions(env.device)).map((q) => q.request_id));
    // The MCP client's own request timeout (60 s by default) would end the call and the question with it.
    env.agent.client.callTool({ name: 'local_shell_create', arguments: {} }, undefined, { timeout: 3_600_000 }).then(
      (r) => env.log(`agent call ended: ${r.isError ? 'error' : 'ran'}`),
      (e) => env.log(`agent call failed: ${e.message}`),
    );
    const question = await env.ctx.waitFor(async () => (await pendingQuestions(env.device)).find((q) => !before.has(q.request_id)) ?? null, {
      timeoutMs: 15_000,
      label: 'the call asks at the host',
    });
    env.state.questions.push({ requestId: question.request_id, askedAtMs: Date.now() });
    env.log(`asking: ${question.request_id}`);
  },
  async answer(env) {
    const { pendingQuestions } = await lib(env, 'approval-flows');
    const newest = (await pendingQuestions(env.device)).at(-1);
    if (!newest) return env.log('nothing waits');
    await env.ctx.ui.invoke(env.device, 'approval_respond', { request_id: newest.request_id, choice: 'deny' });
    env.state.questions = env.state.questions.map((q) => (q.requestId === newest.request_id ? { ...q, answeredAtMs: Date.now() } : q));
    env.log(`answered at host: ${newest.request_id}`);
  },
  async shot(env) {
    const file = path.join(env.dir, `host-${Date.now()}.png`);
    await env.device.page.screenshot({ path: file });
    env.log(`screenshot ${file}`);
  },
  async stop(env) {
    await env.finish(0);
  },
};
