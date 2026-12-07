// Pairing scenarios of the pairing suite: the real app pairs the stand-in remote through the real
// relay, the stand-in scanning the QR code off the app's screen.

import { advanceClock } from './trust-flows.mjs';
import { userJwt } from './backend.mjs';
import { openSettings } from './settings-flows.mjs';
import { scanAndJoin } from './pairing-remote.mjs';
import {
  answerAtHost,
  closePairDialog,
  launchHost,
  pairDialogState,
  pairingFiles,
  pairingRow,
  relayHealth,
  showPairingCode,
  startScenarioRelay,
  waitForPairPhase,
} from './pairing-flows.mjs';

const NOTHING_WITHIN_MS = 1_500;
const QR_LIFETIME_MS = 5 * 60_000;
/** How long the relay used to answer an unknown link from the answer it had, without asking again. */
// The relay reuses a fresh-enough link list for this long; the scenario widens it so a slow
// machine still starts the second pairing inside it.
const OLD_MISS_WINDOW_MS = 60_000;

async function joinFromPhone(ctx, relay, user, qr, name, opts = {}) {
  const { jwt } = await userJwt(user);
  const phone = await scanAndJoin(relay.url, { jwt, qr, name, ...opts });
  ctx.onClose('stand-in phone', () => phone.close());
  return phone;
}

const silent = (promise) => promise.then(() => false, () => true);

/** Shows the code at the host, scans it, and runs the handshake: both sides show their code. */
export async function scanAndCompare(ctx, relay, user, device, name = 'Stand-in iPhone', opts = {}) {
  const qr = await showPairingCode(device);
  const phone = await joinFromPhone(ctx, relay, user, qr, name, opts);
  const phoneCode = await phone.hello();
  const host = await waitForPairPhase(device, 'comparing');
  return { qr, phone, phoneCode, hostCode: host.code.replace(/\s/g, ''), host };
}

/** Confirms on both sides and waits for the phone to get its link. */
export async function confirmBoth(device, phone) {
  phone.confirm();
  await answerAtHost(device, true);
  const linked = await phone.nextMessage({ timeoutMs: 15_000 });
  await waitForPairPhase(device, 'paired');
  return linked;
}

export async function pairTheStandInRemote(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa2', relay, user);
  const { qr, phone, phoneCode, hostCode, host } = await scanAndCompare(ctx, relay, user, device);
  await ctx.shot(device, 'pairing-code-check');
  ctx.checkEqual(qr.startsWith('conduit-pair-v1:'), true, 'the QR code on screen scans to a Conduit pairing offer');
  ctx.checkEqual(phone.offer.expiresAt - Date.now() > QR_LIFETIME_MS - 60_000, true, 'the QR code is good for about five minutes');
  ctx.checkEqual((await pairingRow(ctx, phone.offer.pairingId))?.status, 'pending', 'the pairing waits on the server, pending');
  ctx.step('the host showed a QR code; the stand-in scanned it off the screen and joined the relay on that pairing');

  ctx.checkEqual(hostCode, phoneCode, 'the host and the phone show the same 6-digit code');
  ctx.checkEqual(host.text.includes('Does Stand-in iPhone show the same code?'), true, 'the host names the phone in its question');
  ctx.checkEqual(phone.hostName !== null, true, "the phone learns the host's name");
  ctx.step(`both sides show ${hostCode}`);

  const linked = await confirmBoth(device, phone);
  await ctx.shot(device, 'pairing-paired');
  ctx.checkEqual(linked?.t, 'linked', 'after both confirm, the phone gets its link inside the encrypted session');
  ctx.checkEqual(linked.linkId, phone.offer.pairingId, 'the link id is the pairing the relay routes');
  ctx.checkEqual(linked.linkSecret.equals(phone.offer.secret), false, 'the link secret is fresh, not the QR secret');
  const row = await pairingRow(ctx, phone.offer.pairingId);
  ctx.checkEqual([row?.status, row?.remote_name, row?.user_id], ['active', 'Stand-in iPhone', user.id], 'the server row is active for this account, with the phone named');
  ctx.step('confirmed on both sides: the phone got a fresh link secret and the server row is active');

  const files = pairingFiles(device);
  const sealed = files.find((f) => f.name.startsWith('links-'));
  ctx.checkEqual(Boolean(sealed), true, 'the host kept the link in its sealed link file');
  for (const form of ['hex', 'base64']) {
    const secret = linked.linkSecret.toString(form);
    ctx.checkEqual(files.some((f) => f.bytes.toString('latin1').includes(secret)), false, `the link secret is nowhere on disk in plain ${form}`);
  }
  ctx.step('the link keys are kept sealed on the host, never in plain');

  phone.resendHello();
  ctx.checkEqual(await silent(phone.remote.nextFrame({ timeoutMs: NOTHING_WITHIN_MS })), true, 'the used QR code answers no new phone');
  ctx.checkEqual((await pairDialogState(device))?.phase, 'paired', 'the host stays paired');
  ctx.step('the QR code is used up: a second hello gets no answer');
  await closePairDialog(device, 'Done');
}

export async function qrCodeExpires(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa3', relay, user, { env: { CV_CLOCK: '0' } });
  const qr = await showPairingCode(device);
  const phone = await joinFromPhone(ctx, relay, user, qr);
  await ctx.shot(device, 'pairing-qr-code');
  await advanceClock(device, QR_LIFETIME_MS + 1_000);
  ctx.step("the host showed a QR code, then its clock moved past the code's five minutes");

  ctx.checkEqual(await silent(phone.hello({ timeoutMs: NOTHING_WITHIN_MS * 2 })), true, 'a phone scanning the old code gets no answer');
  const state = await waitForPairPhase(device, 'failed');
  ctx.checkEqual(state.text.includes('The code expired.'), true, 'the host says the code expired');
  ctx.checkEqual((await pairingRow(ctx, phone.offer.pairingId))?.status, 'pending', 'nothing was paired on the server');
  ctx.checkEqual(pairingFiles(device).some((f) => f.name.startsWith('links-')), false, 'the host kept no link');
  ctx.step('the expired code paired nothing: no answer, no link, no active row');
}

export async function replayedFrameRefused(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa4', relay, user);
  const { phone, hostCode } = await scanAndCompare(ctx, relay, user, device);
  phone.resendHello();
  ctx.checkEqual(await silent(phone.remote.nextFrame({ timeoutMs: NOTHING_WITHIN_MS })), true, 'a replayed first handshake message gets no answer');
  ctx.checkEqual((await pairDialogState(device))?.code?.replace(/\s/g, ''), hostCode, 'the host keeps its first code');
  ctx.step('the first handshake message sent again was ignored');

  phone.confirm();
  await ctx.waitFor(async () => (await pairDialogState(device))?.text.includes('Waiting') === false, { timeoutMs: 5_000, label: 'the host takes the confirm' });
  phone.resendLast();
  const state = await waitForPairPhase(device, 'failed');
  ctx.checkEqual(state.text.includes('The connection to the phone broke.'), true, 'a replayed confirm frame is refused and ends the pairing');
  const ended = await ctx.waitFor(async () => ((await pairingRow(ctx, phone.offer.pairingId))?.status === 'removed' ? true : null), {
    timeoutMs: 10_000,
    label: 'the pending pairing ends on the server',
  });
  ctx.checkEqual(ended, true, 'the pending pairing is ended on the server');
  ctx.checkEqual(pairingFiles(device).some((f) => f.name.startsWith('links-')), false, 'the host kept no link');
  ctx.step('a frame sent again on the link was refused: nothing paired');
}

export async function pairedPhoneTakesNoDeviceSlot(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa5', relay, user);
  const before = await ctx.waitFor(async () => {
    const leases = await ctx.leaseRows(user.email);
    return leases.length > 0 ? leases : null;
  }, { timeoutMs: 15_000, label: 'the host holds its vault lease' });
  const devicesBefore = new Set(before.map((l) => l.device_id));
  ctx.step(`the host opened a vault: ${devicesBefore.size} device holds a slot`);

  const { phone } = await scanAndCompare(ctx, relay, user, device);
  const linked = await confirmBoth(device, phone);
  ctx.checkEqual(linked?.t, 'linked', 'the phone paired');
  const after = await ctx.leaseRows(user.email);
  ctx.checkEqual([...new Set(after.map((l) => l.device_id))].sort(), [...devicesBefore].sort(), 'after pairing, the same devices and no other hold slots');
  ctx.checkEqual(after.filter((l) => l.status === 'active').length, before.filter((l) => l.status === 'active').length, 'no new active lease');
  ctx.step('the paired phone holds no device slot');
  await closePairDialog(device, 'Done');
}

/** The phone scans `qr`, both sides compare their code, and both confirm. */
async function pairFromPhone(ctx, relay, user, device, qr, name) {
  const phone = await joinFromPhone(ctx, relay, user, qr, name);
  const phoneCode = await phone.hello();
  const host = await waitForPairPhase(device, 'comparing');
  ctx.checkEqual(host.code.replace(/\s/g, ''), phoneCode, `${device.name} and ${name} show the same code`);
  const linked = await confirmBoth(device, phone);
  return { phone, linked };
}

export async function pairTwoComputersAtOnce(ctx) {
  const relay = await startScenarioRelay(ctx, { RELAY_ACCESS_MISS_REFRESH_MS: String(OLD_MISS_WINDOW_MS) });
  const user = await ctx.createUser('pro');
  const first = await launchHost(ctx, 'pa6', relay, user);
  const second = await launchHost(ctx, 'pa7', relay, user);
  await openSettings(second, 'remotes');

  const startedAt = Date.now();
  const firstQr = await showPairingCode(first);
  await ctx.waitFor(async () => (await relayHealth(relay)).sockets === 1, { timeoutMs: 10_000, label: 'the first computer joins the relay on its pairing' });
  const secondQr = await showPairingCode(second);
  const gap = Date.now() - startedAt;
  ctx.checkEqual(gap < OLD_MISS_WINDOW_MS, true, `the second computer started pairing ${gap} ms after the first, within ${OLD_MISS_WINDOW_MS} ms`);
  ctx.step(`both computers of one account show a QR code, the second ${gap} ms after the first`);

  await ctx.waitFor(async () => (await relayHealth(relay)).sockets === 2, { timeoutMs: 10_000, label: 'the second computer joins the relay on its pairing' });
  await ctx.sleep(NOTHING_WITHIN_MS);
  ctx.checkEqual((await pairDialogState(second))?.phase, 'showing', 'the second computer still shows its QR code, not "Couldn\'t reach Conduit"');
  await ctx.shot(second, 'second-computer-showing');
  ctx.step('the relay let the second computer onto its new pairing at once');

  const a = await pairFromPhone(ctx, relay, user, first, firstQr, 'Stand-in iPhone');
  const b = await pairFromPhone(ctx, relay, user, second, secondQr, 'Stand-in iPad');
  for (const [device, { phone, linked }] of [[first, a], [second, b]]) {
    ctx.checkEqual(linked?.t, 'linked', `${device.name} paired its phone`);
    ctx.checkEqual((await pairingRow(ctx, phone.offer.pairingId))?.status, 'active', `${device.name}'s pairing is active on the server`);
  }
  ctx.step('each computer paired its own phone');
  await closePairDialog(first, 'Done');
  await closePairDialog(second, 'Done');
}
