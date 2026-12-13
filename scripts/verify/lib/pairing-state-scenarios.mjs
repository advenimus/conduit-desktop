// Host states and the paid gate in the pairing suite (docs/REMOTE_LINK.md, Host states): what the
// stand-in phone hears when its host needs an unlock, is away, or its account's plan lapses, and a
// Free account that tries to pair.

import { connectStandInRemote, relayAnswer } from './pairing-remote.mjs';
import { HOST_VAULT_PASSWORD, launchHost, pairingFiles, pairingRow, relayHealth, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone } from './pairing-chat-scenarios.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { openSettings } from './settings-flows.mjs';
import { relayToken } from './backend.mjs';

const START_UNLOCK = '[data-cv-start-unlock]';
const HOST_BACK_MS = 45_000;
const PLAN_CLOSE = 4403;
const HOST_ID_FILE = 'host.json';

/** Quits the host and starts it again on the same data, reaching the same relay. */
async function restartHost(ctx, device, relay) {
  const status = await ctx.quitDevice(device);
  if (status !== 'quit') throw new Error(`${device.name}: the app did not quit normally (${status})`);
  return ctx.launchDevice(device.name, { env: { CONDUIT_DEV_RELAY_URL: relay.url } });
}

export async function hostNeedsUnlockAfterRestart(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa40', relay, user);
  const [{ id: vaultId }] = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults;
  await ctx.ui.invoke(device, 'vault_trust_grant', { vaultId, password: HOST_VAULT_PASSWORD });
  const kept = await pairPhone(ctx, relay, user, device);
  const before = await openSession(ctx, relay, user, kept);
  const ready = await before.request('host.info');
  ctx.checkEqual([ready.result?.needsUnlock, ready.result?.lockedVaults], [false, []], 'with its trusted vault open the host needs no unlock');
  ctx.step('trusted the host vault and paired the phone; the host needs no unlock');

  const back = await restartHost(ctx, device, relay);
  await ctx.ui.waitFor(() => ctx.ui.exists(back, START_UNLOCK), { timeoutMs: 60_000, label: 'the start unlock prompt' });
  await ctx.ui.clickText(back, 'Not now', { exact: true, selector: `${START_UNLOCK} button` });
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(back, START_UNLOCK)), { label: 'the prompt closed' });
  ctx.step('restarted the host and skipped the start unlock');

  const session = await openSession(ctx, relay, user, kept);
  const info = await session.request('host.info');
  ctx.checkEqual([info.result?.needsUnlock, info.result?.lockedVaults], [true, [{ id: vaultId, name: 'Vault' }]], 'the host says it needs an unlock and names the locked trusted vault');
  const summary = await session.request('host.summary');
  ctx.checkEqual([summary.result?.needsUnlock, summary.result?.needsYou], [true, []], 'the summary says the same, with nothing waiting');
  const start = await session.request('chat.start', { provider: 'codex', text: 'hello' });
  ctx.checkEqual(start.error?.code, 'needs_unlock', 'a new chat from the phone is refused until someone unlocks at the host');
  ctx.checkEqual((await session.request('chats.list')).ok, true, 'the phone still lists the chats');
  ctx.step('the phone hears "needs an unlock" with the vault named, and New chat is refused');

  await ctx.ui.invoke(back, 'vault_unlock', { filePath: vaultAt(ctx, 'pa40'), masterPassword: HOST_VAULT_PASSWORD });
  await session.push((m) => m.t === 'host.changed');
  const after = await session.request('host.info');
  ctx.checkEqual([after.result?.needsUnlock, after.result?.lockedVaults], [false, []], 'once unlocked at the host, it needs no unlock');
  ctx.step('unlocked at the host: the phone was told the host changed, and it needs no unlock');
}

export async function hostOffShowsLastSeen(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa41', relay, user);
  const kept = await pairPhone(ctx, relay, user, device);
  const session = await openSession(ctx, relay, user, kept);
  ctx.checkEqual((await session.request('chats.list')).ok, true, 'the phone reaches the host');
  const upTo = Date.now();

  const status = await ctx.quitDevice(device);
  ctx.checkEqual(status, 'quit', 'the host quit');
  const down = await ctx.waitFor(() => session.remote.controls().find((c) => c.type === 'peer' && c.state === 'down') ?? null, { timeoutMs: 15_000, label: 'the phone hears the host left' });
  const left = Date.now();
  ctx.check(typeof down.lastSeenAt === 'number' && down.lastSeenAt >= upTo - 1_000 && down.lastSeenAt <= left + 1_000, `the relay says when it last saw the host (${down.lastSeenAt})`);
  ctx.step('the host went off: the phone heard it leave, with the time');

  const later = await connectStandInRemote(relay.url, { token: await relayToken(user, kept.link), host: kept.host, link: kept.link });
  ctx.onClose('a later phone connection', () => later.close());
  const told = await ctx.waitFor(() => later.controls().find((c) => c.type === 'peer') ?? null, { timeoutMs: 5_000, label: 'the relay tells a later join the host is away' });
  ctx.checkEqual(told, { type: 'peer', state: 'down', lastSeenAt: down.lastSeenAt }, 'a phone that joins later hears the host is away and when it was last seen');
  ctx.step('a phone joining later hears only that the host is away and when it was last seen');
}

export async function lapsedPlanStopsAndResumes(ctx) {
  // Links prove themselves every few seconds here, so the lapse shows at once; the stand-in phone sends its own fresh token.
  const relay = await startScenarioRelay(ctx, { RELAY_SESSION_MAX_MS: '4000', RELAY_REFRESH_INTERVAL_MS: '1000', RELAY_EXPIRY_GRACE_MS: '120000' });
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa42', relay, user);
  const kept = await pairPhone(ctx, relay, user, device);
  const session = await openSession(ctx, relay, user, kept);
  ctx.checkEqual((await session.request('chats.list')).ok, true, 'on Pro the phone reaches the host');
  const files = pairingFiles(device).map((f) => f.name).sort();

  await ctx.setTier(user.id, 'free');
  session.remote.refresh(await relayToken(user, kept.link));
  const closed = await Promise.race([session.remote.whenClosed(), ctx.sleep(15_000).then(() => null)]);
  ctx.checkEqual(closed?.code, PLAN_CLOSE, "the open link is closed for the plan at the phone's next fresh token");
  ctx.checkEqual(await relayAnswer(relay.url, { token: await relayToken(user, kept.link), host: kept.host, link: kept.link }), 403, 'the phone is refused for the plan on the next connect');
  await ctx.waitFor(async () => (await relayHealth(relay)).sockets === 0, { timeoutMs: 15_000, label: 'the host is off the relay too' });
  ctx.checkEqual((await pairingRow(ctx, kept.link))?.status, 'active', 'the pairing is kept on the server');
  ctx.checkEqual(pairingFiles(device).map((f) => f.name).sort(), files, 'the host keeps the link keys');
  ctx.step('the plan lapsed: the link stopped for the plan on both sides, and the pairing is kept');

  await ctx.setTier(user.id, 'pro');
  await ctx.waitFor(async () => (await relayHealth(relay)).sockets >= 1, { timeoutMs: HOST_BACK_MS, label: 'the host joins the relay again on renewal' });
  const renewed = await openSession(ctx, relay, user, kept);
  ctx.checkEqual((await renewed.request('chats.list')).ok, true, 'on renewal the same pairing reaches the host again');
  ctx.step('renewed: the same pairing works again, with nothing paired again');
}

export async function freePlanCannotPair(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('free');
  const device = await launchHost(ctx, 'pa43', relay, user);
  await openSettings(device, 'remotes');
  const plan = await device.page.evaluate(() => {
    const button = [...document.querySelectorAll('[data-cv-settings] button')].find((b) => b.textContent?.trim() === 'Pair your phone');
    return {
      badge: document.querySelector('[data-cv-settings] [data-cv-plan-badge]')?.textContent ?? null,
      disabled: button?.disabled ?? null,
      text: document.querySelector('[data-cv-settings]')?.innerText ?? '',
    };
  });
  ctx.checkEqual([plan.badge, plan.disabled], ['Pro and Team', true], 'the Paired phones tab carries the plan pill and its button is off');
  ctx.check(plan.text.includes('Pairing a phone is part of Pro and Team.'), `the tab says pairing is part of Pro and Team: ${JSON.stringify(plan.text)}`);
  ctx.check(!/https?:|buy|upgrade|\$/i.test(plan.text.split('Pairing a phone is part of')[1] ?? ''), 'the plan note shows no URL, price, buy or upgrade wording');
  ctx.check(plan.text.includes('See plans'), 'the plan note carries one See plans link');
  const refused = await ctx.ui.invoke(device, 'pairing_start');
  ctx.checkEqual([refused.phase, refused.reason], ['failed', 'plan'], 'the host itself refuses to pair on Free');
  ctx.check(refused.message.includes('Pairing a phone is part of Pro and Team.'), `the refusal says pairing is part of Pro and Team: ${JSON.stringify(refused.message)}`);
  ctx.checkEqual(await ctx.rows('pairings', { user_id: user.id }), [], 'no pairing was recorded');
  ctx.checkEqual(pairingFiles(device).map((f) => f.name).filter((name) => name !== HOST_ID_FILE), [], 'the host kept no link keys, only its own host id');
  await ctx.shot(device, 'free-plan-pair');
  ctx.step('on Free the tab is badged and its button off, and the host refuses to pair');
}
