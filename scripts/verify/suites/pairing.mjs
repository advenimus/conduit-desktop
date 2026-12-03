// Phones paired to a host, run as remotes. Until the relay service and pairing exist, the plumbing
// scenario proves the harness pieces the later checks build on: a stand-in relay on this computer, a
// stand-in remote, and the host device's main process reaching the relay. The pairing checks are
// pending until the changes that build them replace them with runs.

import crypto from 'node:crypto';
import { connectStandInRemote } from '../lib/pairing-remote.mjs';
import { hostFrames, hostSend, joinRelayAsHost, leaveRelay, startScenarioRelay, waitForHostFrames } from '../lib/pairing-flows.mjs';

const NOTHING_WITHIN_MS = 500;

async function joinRemote(ctx, relay, link) {
  const remote = await connectStandInRemote(relay.url, link);
  ctx.onClose(`stand-in remote ${link.account}`, () => remote.close());
  return remote;
}

async function standInLink(ctx) {
  const relay = await startScenarioRelay(ctx);
  const device = await ctx.launchDevice('pa1');
  await ctx.flows.waitForScreen(device, 'auth');
  const link = { account: `verify-${ctx.runId}-a`, host: 'pa1' };

  await joinRelayAsHost(device, relay.url, link);
  const remote = await joinRemote(ctx, relay, link);
  const stranger = await joinRemote(ctx, relay, { account: `verify-${ctx.runId}-b`, host: link.host });
  ctx.checkEqual(relay.stats().connected, 3, 'the host, its remote and a remote of another account are on the relay');
  ctx.step('host probe, stand-in remote and a stranger joined the stand-in relay');

  const ask = new Uint8Array(crypto.randomBytes(48));
  remote.send(ask);
  const [got] = await waitForHostFrames(device, 1);
  ctx.checkEqual(Buffer.from(got).toString('hex'), Buffer.from(ask).toString('hex'), "the remote's frame reaches the host's main process byte for byte");

  const reply = new Uint8Array(crypto.randomBytes(32));
  await hostSend(device, reply);
  const back = await remote.nextFrame();
  ctx.checkEqual(Buffer.from(back).toString('hex'), Buffer.from(reply).toString('hex'), "the host's frame reaches the remote byte for byte");
  ctx.step('a frame went remote to host and another host to remote, unchanged');

  const strangerHeard = await stranger.nextFrame({ timeoutMs: NOTHING_WITHIN_MS }).then(() => true, () => false);
  ctx.checkEqual(strangerHeard, false, "a remote of another account hears nothing of the host's reply");
  stranger.send(Uint8Array.from([1, 2, 3]));
  await ctx.waitFor(() => relay.stats().dropped === 1, { timeoutMs: 5_000, label: "the relay drops the stranger's frame" });
  ctx.checkEqual((await hostFrames(device)).length, 1, "the host never gets the other account's frame");
  ctx.step('frames never cross accounts');

  await leaveRelay(device);
  await ctx.waitFor(() => relay.stats().connected === 2, { timeoutMs: 5_000, label: 'the host probe leaves the relay' });
  ctx.step('host probe left the relay');
}

const PENDING = [
  ['relay-needs-a-session', 'The relay refuses a link with no valid signed-in session', 'needs the relay service and its session check'],
  ['relay-rechecks-an-expired-session', 'The relay checks an expired session again and drops the link when it is no longer valid', 'needs the relay service and its session re-check'],
  ['host-reconnects-after-a-drop', 'The host link comes back by itself after the relay drops it', 'needs the host side of the relay link'],
  ['pair-the-stand-in-remote', 'The host shows a QR code, both sides show the same short code, and confirming it on both pairs the stand-in remote with fresh link keys', 'needs pairing a remote from the host'],
  ['qr-code-expires', 'A QR code older than a few minutes no longer pairs', 'needs pairing a remote from the host'],
  ['replayed-frame-refused', 'A frame sent again on the link is refused', 'needs the pairing handshake and its sequence counter'],
  ['paired-phone-takes-no-device-slot', 'A paired phone does not use up a device slot', 'needs pairing a remote from the host'],
  ['remove-from-the-host', 'Removing a phone at the host cuts its access at once and the host list drops it', 'needs listing and removing remotes'],
  ['remove-from-another-device', 'Removing a phone from another signed-in device cuts its access at once', 'needs listing and removing remotes'],
  ['read-a-chat-and-send', "The remote lists and reads the host's chats and sends a message", 'needs the host side of the remote chat link'],
  ['start-a-chat-with-mode-and-reach', 'The remote starts a chat with an approval mode and vault reach', 'needs the host side of the remote chat link'],
  ['no-hand-takeover', 'The remote can never take over a session by hand', 'needs the host side of the remote chat link'],
  ['approve-from-the-remote', "The remote approves a question bound to its id, the exact call and an expiry, and the host re-checks all three", 'needs approving from the phone'],
  ['first-answer-wins', 'An answer from the remote and one at the host: the first wins and the other is told', 'needs approving from the phone'],
  ['reveal-goes-to-the-agent', 'A reveal approved from the remote goes to the agent, and no password ever reaches the remote', 'needs approving from the phone'],
  ['rewind-from-the-remote', 'A rewind from the remote is applied like one at the host', 'needs rewind from the phone'],
  ['host-needs-unlock-after-restart', 'After a restart the host reports it needs an unlock until someone unlocks it there', 'needs the host states on the remote link'],
  ['host-off-shows-last-seen', 'With the host off the remote gets only its name and when it was last seen, and no chat history', 'needs the host states on the remote link'],
  ['push-says-nothing-about-the-work', 'The host sends only the three fixed push messages, which name no host, chat or work', 'needs push for the phone'],
  ['free-plan-cannot-pair', 'Pairing is refused on the Free plan', 'needs the paid gate for pairing'],
  ['lapsed-plan-stops-and-resumes', 'When the paid plan ends the pairing stops but is kept, and works again on renewal', 'needs the paid gate for pairing'],
  ['scheduled-chats-from-the-remote', 'The remote lists scheduled chats, pauses, resumes and runs one now, and cannot create or change a schedule', 'needs scheduled chats on the phone'],
];

export default {
  id: 'pairing',
  title: 'Phones paired to a host',
  scenarios: [
    {
      id: 'stand-in-link',
      title: "The stand-in remote and the host device's main process pass frames unchanged through the stand-in relay, and never to another account",
      needsBackend: false,
      run: standInLink,
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
