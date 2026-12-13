// Removal scenarios of the pairing suite: the stand-in phone, paired in the app and holding a session
// on its link, is removed in Settings, Paired phones, at its host or on another signed-in computer of the
// same account. It must lose access at once, well inside the time the relay reuses an answer.

import { relayToken } from './backend.mjs';
import { openLinkSession, relayAnswer } from './pairing-remote.mjs';
import { launchHost, pairingFiles, pairingRow, relayHealth, startScenarioRelay } from './pairing-flows.mjs';
import { pairPhone } from './pairing-chat-scenarios.mjs';
import { cancelSettings, openSettings } from './settings-flows.mjs';
import { clickText, withTimeout } from './ui.mjs';

const REMOVED = 4404;
/** Far below the relay's 60 s answer reuse and 5 minute re-check: only the revoke can be this fast. */
const AT_ONCE_MS = 5_000;
const HOST_BACK_MS = 45_000;
const STAYS_OFF_MS = 3_000;

async function openSession(ctx, relay, user, kept) {
  const token = await relayToken(user, kept.link);
  const session = await openLinkSession(relay.url, { token, kept, peerTimeoutMs: HOST_BACK_MS });
  ctx.onClose('stand-in phone session', () => session.close());
  return session;
}

/** The rows Settings, Paired phones shows: each phone's id, the list it is in and its text. */
function remoteRows(device) {
  return withTimeout(
    device.page.evaluate(() =>
      [...document.querySelectorAll('[data-cv-remote-row]')].map((row) => ({
        id: row.getAttribute('data-cv-remote-row'),
        list: row.closest('section')?.querySelector('h3')?.textContent ?? null,
        text: row.textContent ?? '',
      })),
    ),
    10_000,
    `${device.name}: read the remotes list`,
  );
}

function waitForRows(ctx, device, accept, label) {
  return ctx.waitFor(async () => {
    const rows = await remoteRows(device);
    return accept(rows) ? rows : null;
  }, { timeoutMs: 15_000, label: `${device.name}: ${label}` });
}

/** Clicks Remove on the phone's row and confirms; returns when the confirm was clicked. */
async function removeInSettings(device, linkId) {
  await clickText(device, 'Remove', { exact: true, selector: `[data-cv-remote-row="${linkId}"] button` });
  await clickText(device, 'Remove', { exact: true, selector: '[role="dialog"] button:not([data-cv-remote-row] button)' });
}

/** Pairs the stand-in phone at a new host and opens a session the host answers. */
async function pairedWithSession(ctx, name) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const host = await launchHost(ctx, name, relay, user);
  const kept = await pairPhone(ctx, relay, user, host);
  const session = await openSession(ctx, relay, user, kept);
  const info = await session.request('host.info');
  ctx.checkEqual(info.ok, true, 'the host answers the paired phone');
  ctx.step('the phone opened a session on its link and the host answered');
  return { relay, user, host, kept, session };
}

/** After a removal: the phone was cut at once, cannot come back, and the host serves the link no more. */
async function expectCutAtOnce(ctx, { relay, user, kept, session, removedAt }) {
  const closed = await Promise.race([session.remote.whenClosed(), ctx.sleep(AT_ONCE_MS).then(() => null)]);
  ctx.checkEqual(closed?.code, REMOVED, 'the relay closes the phone\'s open link with 4404 ("removed")');
  ctx.checkEqual(Date.now() - removedAt < AT_ONCE_MS, true, `the phone was cut within ${AT_ONCE_MS / 1000} s of the removal`);
  const token = await relayToken(user, kept.link);
  ctx.checkEqual(await relayAnswer(relay.url, { token, host: kept.host, link: kept.link }), 404, 'the phone joining again is refused with 404 at once');
  ctx.step('the phone lost access at once: its link closed with 4404 and joining again gets 404');

  const row = await pairingRow(ctx, kept.link);
  ctx.checkEqual([row?.status, typeof row?.removed_at, typeof row?.removed_from], ['removed', 'string', 'string'], 'the server keeps a record of the removal: when, and from which device');
  await ctx.waitFor(async () => ((await relayHealth(relay)).sockets === 0 ? true : null), { timeoutMs: AT_ONCE_MS, label: 'nothing of the link is left on the relay' });
  await ctx.sleep(STAYS_OFF_MS);
  ctx.checkEqual((await relayHealth(relay)).sockets, 0, 'the host does not join the removed link again');
  ctx.step('the server row records the removal, and the host left the link for good');
}

/** The host dropped the link's keys: its sealed link file no longer holds them. */
async function expectKeysDropped(ctx, host, sizeBefore) {
  const after = await ctx.waitFor(async () => {
    const sealed = pairingFiles(host).find((f) => f.name.startsWith('links-'));
    return sealed && sealed.bytes.length < sizeBefore ? sealed.bytes.length : null;
  }, { timeoutMs: 15_000, label: 'the host drops the link keys' });
  ctx.checkEqual(after < sizeBefore, true, 'the host rewrote its sealed link file without the removed link');
  ctx.step('the host dropped the link and its sealed keys');
}

const sealedSize = (device) => pairingFiles(device).find((f) => f.name.startsWith('links-'))?.bytes.length ?? 0;

export async function removeFromTheHost(ctx) {
  const paired = await pairedWithSession(ctx, 'pa20');
  const { host, kept } = paired;
  await openSettings(host, 'remotes');
  const listed = await waitForRows(ctx, host, (rows) => rows.some((r) => r.id === kept.link && r.text.includes('Last used within the hour')), 'the phone shows as used');
  const mine = listed.find((r) => r.id === kept.link);
  ctx.checkEqual(mine.list, 'On this computer', 'the host lists the phone under this computer');
  ctx.checkEqual(mine.text.includes('Stand-in iPhone'), true, 'the row names the phone');
  ctx.checkEqual(typeof (await pairingRow(ctx, kept.link))?.last_used_at, 'string', 'the host noted the use on the server');
  await ctx.shot(host, 'remotes-list');
  ctx.step('Settings, Paired phones lists the phone with when it was paired and last used');

  const before = sealedSize(host);
  const removedAt = Date.now();
  await removeInSettings(host, kept.link);
  await expectCutAtOnce(ctx, { ...paired, removedAt });
  await waitForRows(ctx, host, (rows) => !rows.some((r) => r.id === kept.link), 'the phone leaves the list');
  await ctx.shot(host, 'remotes-removed');
  ctx.step('the list no longer shows the phone');
  await expectKeysDropped(ctx, host, before);
  await cancelSettings(host);
}

export async function removeFromAnotherDevice(ctx) {
  const paired = await pairedWithSession(ctx, 'pa21');
  const { relay, user, host, kept } = paired;
  const other = await launchHost(ctx, 'pa22', relay, user);
  await openSettings(other, 'remotes');
  const listed = await waitForRows(ctx, other, (rows) => rows.some((r) => r.id === kept.link), 'the phone of the other computer shows');
  const row = listed.find((r) => r.id === kept.link);
  ctx.checkEqual(row.list, 'On your other computers', 'another signed-in computer lists the phone under the account\'s other computers');
  ctx.checkEqual(/On .+\. Paired /.test(row.text), true, 'the row names the computer the phone is paired to');
  await ctx.shot(other, 'remotes-other-computer');
  ctx.step('a second computer of the account lists the phone paired to the first');

  const before = sealedSize(host);
  await openSettings(host, 'remotes');
  await waitForRows(ctx, host, (rows) => rows.some((r) => r.id === kept.link), 'the host lists its phone');
  const removedAt = Date.now();
  await removeInSettings(other, kept.link);
  await expectCutAtOnce(ctx, { ...paired, removedAt });
  await expectKeysDropped(ctx, host, before);
  await waitForRows(ctx, host, (rows) => !rows.some((r) => r.id === kept.link), 'the host list drops the phone by itself');
  ctx.step("the host, told by the relay, checked the server, dropped the phone and updated its open list");
  await cancelSettings(host);
  await cancelSettings(other);
}
