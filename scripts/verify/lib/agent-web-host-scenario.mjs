// Trust suite scenario: an outside agent reads and screenshots a web session of a trusted vault, with
// the window closed to the tray. The user opens the page from the vault's web entry; the window then
// closes, the trusted vault stays open, and the page waits in the hidden session host.

import { connectExternalAgent } from './external-agents.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { closeToTray, launchTrustDevice, processAlive, reopenFromTray, trayState } from './trust-flows.mjs';
import { counterPage, openWebSession, saveSessionShot, viewHome } from './web-host-flows.mjs';

const PASSWORD = 'verify-trust-password-1';
const DEVICE = 'tr26';
// The page counts ten times a second; over this wait a throttled page manages a few ticks at most.
const RUN_WAIT_MS = 3_000;
const MIN_TICKS = 20;

async function readCounter(agent, sessionId) {
  const res = await agent.callToolRaw('website_read_content', { connection_id: sessionId, selector: '#n', format: 'text' });
  return { ok: !res.isError, ticks: Number(res.data?.content), text: res.text.slice(0, 200) };
}

async function screenshot(agent, sessionId) {
  const res = await agent.callToolRaw('website_screenshot', { connection_id: sessionId, format: 'png', max_width: 0 }, { timeoutMs: 30_000 });
  const image = res.result?.content?.find((c) => c.type === 'image')?.data ?? '';
  return { ok: !res.isError && image.length > 0, image, text: res.isError ? res.text.slice(0, 200) : '' };
}

async function agentKeepsRunning(ctx, agent, sessionId, label) {
  const before = await readCounter(agent, sessionId);
  const firstShot = await screenshot(agent, sessionId);
  await ctx.ui.sleep(RUN_WAIT_MS);
  const after = await readCounter(agent, sessionId);
  const secondShot = await screenshot(agent, sessionId);
  ctx.check(before.ok && after.ok, `${label}: the agent reads the page (${before.text} / ${after.text})`);
  ctx.check(after.ticks - before.ticks >= MIN_TICKS, `${label}: the page the agent reads keeps running at full speed (${after.ticks - before.ticks} ticks in ${RUN_WAIT_MS / 1000} s)`);
  ctx.check(firstShot.ok && secondShot.ok, `${label}: the agent's screenshots work (${firstShot.text || 'ok'} / ${secondShot.text || 'ok'})`);
  ctx.check(firstShot.image !== secondShot.image, `${label}: the second screenshot shows the page moved on`);
  return { ticks: after.ticks, image: secondShot.image };
}

export async function agentWebSessionWithWindowClosed(ctx) {
  const { flows, ui } = ctx;
  const file = vaultAt(ctx, DEVICE);
  const device = await launchTrustDevice(ctx, DEVICE);
  await flows.enterLocalMode(device);
  await flows.createVault(device, file, PASSWORD);
  const page = await counterPage(ctx, DEVICE);
  const site = await flows.addEntry(device, { name: `${DEVICE} status site`, entry_type: 'web', host: page.url, port: null });
  const vault = (await ui.invoke(device, 'open_vaults_list')).vaults.find((v) => v.path === file);
  ctx.check(!!vault, 'the vault just created is listed open');
  await ui.invoke(device, 'vault_trust_grant', { vaultId: vault.id, password: PASSWORD });
  ctx.checkEqual((await ui.invoke(device, 'vault_trust_list')).map((r) => r.vaultId), [vault.id], 'the vault is trusted');

  const sessionId = await openWebSession(device, page.url, { vaultId: vault.id, entryId: site.id });
  await ctx.waitFor(async () => (await viewHome(device, page.url)).home === 'main', { timeoutMs: 15_000, label: 'the page shows in the window' });
  const agent = await connectExternalAgent(ctx, device);
  await ctx.waitFor(async () => (await readCounter(agent, sessionId)).ticks > 0, { timeoutMs: 15_000, label: 'the agent reads the loaded page' });
  const listed = (await agent.callTool('connection_list', {})).connections.find((c) => c.id === sessionId);
  ctx.checkEqual([listed?.connection_type, listed?.entry_id, listed?.vault?.id], ['web', site.id, vault.id], 'the agent lists the web session with its entry and vault');
  ctx.step('the user opened the trusted vault\'s web entry; the agent lists and reads it');
  saveSessionShot(ctx, (await agentKeepsRunning(ctx, agent, sessionId, 'window open')).image, `${DEVICE}-agent-window-open`);

  await closeToTray(device);
  ctx.check(processAlive(device), 'the app keeps running after its window closes');
  ctx.checkEqual((await trayState(device)).visible, false, 'the window is hidden');
  ctx.checkEqual(await ui.invoke(device, 'vault_is_unlocked', { filePath: file }), true, 'the trusted vault stays open with the window closed');
  const parked = await viewHome(device, page.url);
  ctx.checkEqual([parked.home, parked.visible], ['host', false], 'the page waits in the hidden session host, not in the hidden window');
  const closed = await agentKeepsRunning(ctx, agent, sessionId, 'window closed');
  saveSessionShot(ctx, closed.image, `${DEVICE}-agent-window-closed`);
  const stillListed = (await agent.callTool('connection_list', {})).connections.some((c) => c.id === sessionId);
  ctx.check(stillListed, 'the agent still lists the web session with the window closed');
  ctx.step('window closed to the tray: the agent read and screenshotted the trusted vault\'s page, and it kept running');

  ctx.step(`reopened through the ${await reopenFromTray(device)}`);
  await ctx.waitFor(async () => (await viewHome(device, page.url)).home === 'main', { timeoutMs: 10_000, label: 'the page shows in the window again' });
  const reopened = await agentKeepsRunning(ctx, agent, sessionId, 'window reopened');
  ctx.check(reopened.ticks > closed.ticks, 'the reopened window shows the same page, still counting');
  ctx.step('reopened: the same page is back in the window, live, and the agent still reads it');

  ctx.checkEqual(await ctx.quitDevice(device), 'quit', 'the app quits normally with the session in the host');
}
