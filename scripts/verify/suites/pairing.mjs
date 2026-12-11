// Phones paired to a host, run as remotes. Each scenario runs the real relay service against the
// local Appwrite. Pairing scenarios run the app's own Pair your phone with the stand-in phone, and the
// chat scenarios then use the phone's link to the host's chats; the relay-only scenarios write
// pairing rows as the service and use a probe in the host device's main process. Checks still
// pending wait for the changes that build them.

import crypto from 'node:crypto';
import { endSessions, jwtForSession, userJwt } from '../lib/backend.mjs';
import { connectStandInRemote, relayAnswer } from '../lib/pairing-remote.mjs';
import {
  hostFrames,
  hostSend,
  joinRelayAsHost,
  leaveRelay,
  pairedLink,
  relayHealth,
  startScenarioRelay,
  waitForHostFrames,
} from '../lib/pairing-flows.mjs';
import { pairedPhoneTakesNoDeviceSlot, pairTheStandInRemote, pairTwoComputersAtOnce, qrCodeExpires, replayedFrameRefused } from '../lib/pairing-scenarios.mjs';
import { hostReconnectsAfterADrop, noHandTakeover, readAChatAndSend, startAChatWithModeAndReach } from '../lib/pairing-chat-scenarios.mjs';
import { removeFromAnotherDevice, removeFromTheHost } from '../lib/pairing-remove-scenarios.mjs';
import { alwaysAskNeedsPairingAgain, approveFromTheRemote, firstAnswerWins, revealGoesToTheAgent } from '../lib/pairing-approval-scenarios.mjs';
import { rewindFromTheRemote, scheduledChatsFromTheRemote, sessionPicturesOnlyOfTheChat } from '../lib/pairing-phone-scenarios.mjs';
import { hostPushesThroughTheServer, lookupBesideTheApp } from '../lib/pairing-push-scenarios.mjs';
import { freePlanCannotPair, hostNeedsUnlockAfterRestart, hostOffShowsLastSeen, lapsedPlanStopsAndResumes } from '../lib/pairing-state-scenarios.mjs';

const NOTHING_WITHIN_MS = 500;
const SESSION_CLOSE = 4401;

async function joinRemote(ctx, relay, target) {
  const remote = await connectStandInRemote(relay.url, target);
  ctx.onClose('stand-in remote', () => remote.close());
  return remote;
}

const hex = (bytes) => Buffer.from(bytes).toString('hex');

async function standInLink(ctx) {
  const relay = await startScenarioRelay(ctx);
  const ann = await ctx.createUser('pro');
  const bob = await ctx.createUser('pro');
  const host = crypto.randomUUID();
  const annLink = await pairedLink(ctx, ann, { host });
  const bobLink = await pairedLink(ctx, bob, { host });
  const { jwt: annJwt } = await userJwt(ann);
  const { jwt: bobJwt } = await userJwt(bob);
  const device = await ctx.launchDevice('pa1');
  await ctx.flows.waitForScreen(device, 'auth');

  await joinRelayAsHost(device, relay.url, { jwt: annJwt, ...annLink });
  const remote = await joinRemote(ctx, relay, { jwt: annJwt, ...annLink });
  const stranger = await joinRemote(ctx, relay, { jwt: bobJwt, ...bobLink });
  ctx.checkEqual((await relayHealth(relay)).sockets, 3, "the host, its remote and another user's remote on the same host id are on the relay");
  ctx.step("host probe, the user's remote and another user's remote joined the relay with their sessions");

  const ask = new Uint8Array(crypto.randomBytes(48));
  remote.send(ask);
  const [got] = await waitForHostFrames(device, 1);
  ctx.checkEqual(hex(got), hex(ask), "the remote's frame reaches the host's main process byte for byte");
  const reply = new Uint8Array(crypto.randomBytes(32));
  await hostSend(device, reply);
  ctx.checkEqual(hex(await remote.nextFrame()), hex(reply), "the host's frame reaches the remote byte for byte");
  ctx.step('a frame went remote to host and another host to remote, unchanged');

  const strangerHeard = await stranger.nextFrame({ timeoutMs: NOTHING_WITHIN_MS }).then(() => true, () => false);
  ctx.checkEqual(strangerHeard, false, "another user's remote hears nothing of the host's reply");
  stranger.send(Uint8Array.from([3, 1, 2, 3]));
  await ctx.sleep(NOTHING_WITHIN_MS);
  ctx.checkEqual((await hostFrames(device)).length, 1, "the host never gets the other user's frame");
  ctx.checkEqual(await relayAnswer(relay.url, { jwt: bobJwt, ...annLink }), 404, "another user cannot join this user's link");
  ctx.step('frames never cross users, and no user joins a link that is not theirs');

  await leaveRelay(device);
  await ctx.waitFor(async () => (await relayHealth(relay)).sockets === 2, { timeoutMs: 5_000, label: 'the host probe leaves the relay' });
  ctx.step('host probe left the relay');
}

async function relayNeedsASession(ctx) {
  const relay = await startScenarioRelay(ctx);
  const ann = await ctx.createUser('pro');
  const freeUser = await ctx.createUser('free');
  const bob = await ctx.createUser('pro');
  const link = await pairedLink(ctx, ann);
  const removed = await pairedLink(ctx, ann, { status: 'removed' });
  const freeLink = await pairedLink(ctx, freeUser);
  const { jwt } = await userJwt(ann);
  const { jwt: freeJwt } = await userJwt(freeUser);
  const { jwt: bobJwt } = await userJwt(bob);

  const answers = {
    noSession: await relayAnswer(relay.url, { ...link }),
    notAJwt: await relayAnswer(relay.url, { jwt: 'not-a-session', ...link }),
    forged: await relayAnswer(relay.url, { jwt: `${jwt.slice(0, -4)}AAAA`, ...link }),
    freePlan: await relayAnswer(relay.url, { jwt: freeJwt, ...freeLink }),
    removedLink: await relayAnswer(relay.url, { jwt, ...removed }),
    otherUsersLink: await relayAnswer(relay.url, { jwt: bobJwt, ...link }),
    otherHost: await relayAnswer(relay.url, { jwt, link: link.link, host: crypto.randomUUID() }),
    valid: await relayAnswer(relay.url, { jwt, ...link }),
  };
  ctx.checkEqual(
    answers,
    { noSession: 401, notAJwt: 401, forged: 401, freePlan: 403, removedLink: 404, otherUsersLink: 404, otherHost: 404, valid: 'open' },
    'the relay lets in only a valid session of a user with pairing on their own live link',
  );
  ctx.step('no session, a malformed or forged one: 401; Free plan: 403; removed, foreign or wrong-host link: 404; valid: open');

  await endSessions(ann.id);
  ctx.checkEqual(await relayAnswer(relay.url, { jwt, ...link }), 401, 'a JWT of a signed-out session no longer opens a link');
  ctx.step('after the user signs out everywhere, the same JWT is refused');
  const health = await relayHealth(relay);
  ctx.checkEqual([health.status, health.sockets], ['ok', 0], 'refused links leave nothing open on the relay');
}

async function relayRechecksAnExpiredSession(ctx) {
  const relay = await startScenarioRelay(ctx, { RELAY_RECHECK_MS: '2000', RELAY_EXPIRY_GRACE_MS: '1000' });
  const ann = await ctx.createUser('pro');
  const bob = await ctx.createUser('pro');
  const stale = await pairedLink(ctx, ann);
  const kept = await pairedLink(ctx, ann);
  const bobs = await pairedLink(ctx, bob);
  const annSession = await userJwt(ann, { durationSeconds: 8 });
  const { jwt: bobJwt } = await userJwt(bob);

  const unrefreshed = await joinRemote(ctx, relay, { jwt: annSession.jwt, ...stale });
  const refreshed = await joinRemote(ctx, relay, { jwt: annSession.jwt, ...kept });
  const bobRemote = await joinRemote(ctx, relay, { jwt: bobJwt, ...bobs });
  ctx.step('two links of one user on an 8 s session, and a link of another user');

  refreshed.refresh(await jwtForSession(annSession.sessionSecret, { durationSeconds: 120 }));
  await ctx.waitFor(() => refreshed.controls().filter((c) => c.type === 'session').length === 2, {
    timeoutMs: 5_000,
    label: 'the relay accepts the fresh session',
  });
  ctx.step('one link sent a fresh session over the link');

  const closed = await Promise.race([unrefreshed.whenClosed(), ctx.sleep(20_000).then(() => null)]);
  ctx.checkEqual(closed?.code, SESSION_CLOSE, 'the link that sent no fresh session is closed with 4401 once its session expires');
  ctx.checkEqual(refreshed.closedWith(), null, 'the link that sent a fresh session stays open past the old expiry');
  ctx.step('the session expired: the link without a fresh one closed with 4401, the refreshed one stayed');

  await endSessions(bob.id);
  const revoked = await Promise.race([bobRemote.whenClosed(), ctx.sleep(10_000).then(() => null)]);
  ctx.checkEqual(revoked?.code, SESSION_CLOSE, "a signed-out user's open link is closed with 4401 at the next re-check");
  await ctx.sleep(2_500);
  ctx.checkEqual(refreshed.closedWith(), null, "another user's link stays open");
  ctx.step("signing out everywhere closed that user's open link at the re-check, and only theirs");
}

const PENDING = [];

export default {
  id: 'pairing',
  title: 'Phones paired to a host',
  scenarios: [
    {
      id: 'stand-in-link',
      title: "The stand-in remote and the host device's main process pass frames unchanged through the relay with one user's session, and never to another user",
      needsBackend: true,
      run: standInLink,
    },
    {
      id: 'relay-needs-a-session',
      title: 'The relay refuses a link with no valid signed-in session, a plan without pairing, or a link that is not the live link of that user and host',
      needsBackend: true,
      run: relayNeedsASession,
    },
    {
      id: 'relay-rechecks-an-expired-session',
      title: 'The relay closes a link whose session expired without a fresh one, keeps a refreshed one, and drops a signed-out user at the next re-check',
      needsBackend: true,
      run: relayRechecksAnExpiredSession,
    },
    {
      id: 'pair-the-stand-in-remote',
      title: 'The host shows a QR code, both sides show the same short code, and confirming it on both pairs the stand-in remote with fresh link keys kept sealed',
      needsBackend: true,
      run: pairTheStandInRemote,
    },
    {
      id: 'pair-two-computers-at-once',
      title: 'A second computer of the account starts pairing seconds after the first, and each pairs its own phone',
      needsBackend: true,
      run: pairTwoComputersAtOnce,
    },
    {
      id: 'qr-code-expires',
      title: 'A QR code older than a few minutes no longer pairs',
      needsBackend: true,
      run: qrCodeExpires,
    },
    {
      id: 'replayed-frame-refused',
      title: 'A handshake or link frame sent again is refused, and nothing is paired',
      needsBackend: true,
      run: replayedFrameRefused,
    },
    {
      id: 'paired-phone-takes-no-device-slot',
      title: 'A paired phone does not use up a device slot',
      needsBackend: true,
      run: pairedPhoneTakesNoDeviceSlot,
    },
    {
      id: 'host-reconnects-after-a-drop',
      title: 'The host link comes back by itself after the relay drops it, the phone opens a new session, and a frame from the old one ends it',
      needsBackend: true,
      run: hostReconnectsAfterADrop,
    },
    {
      id: 'read-a-chat-and-send',
      title: "The remote lists and reads the host's chats, sends a message, watches the reply come in, and each request is logged under the phone",
      needsBackend: true,
      run: readAChatAndSend,
    },
    {
      id: 'start-a-chat-with-mode-and-reach',
      title: 'The remote starts a chat with an approval mode and vault reach, checked as New chat checks them',
      needsBackend: true,
      run: startAChatWithModeAndReach,
    },
    {
      id: 'no-hand-takeover',
      title: 'The remote can never take over a session by hand: the host takes no such request and logs the refusal',
      needsBackend: true,
      run: noHandTakeover,
    },
    {
      id: 'remove-from-the-host',
      title: 'Removing a phone at the host cuts its access at once and the host list drops it',
      needsBackend: true,
      run: removeFromTheHost,
    },
    {
      id: 'remove-from-another-device',
      title: 'Removing a phone from another signed-in device cuts its access at once',
      needsBackend: true,
      run: removeFromAnotherDevice,
    },
    {
      id: 'approve-from-the-remote',
      title: 'The remote approves a question bound to its id, the exact call and an expiry, and the host re-checks all three',
      needsBackend: true,
      run: approveFromTheRemote,
    },
    {
      id: 'first-answer-wins',
      title: 'An answer from the remote and one at the host: the first wins and the other is told',
      needsBackend: true,
      run: firstAnswerWins,
    },
    {
      id: 'reveal-goes-to-the-agent',
      title: "A reveal approved from the remote needs the phone key's signature over the offer, goes to the agent, and no password ever reaches the remote",
      needsBackend: true,
      run: revealGoesToTheAgent,
    },
    {
      id: 'always-ask-needs-pairing-again',
      title: 'A remote paired without an approval key must pair again to allow an always-ask question; its Deny and normal answers still work',
      needsBackend: true,
      run: alwaysAskNeedsPairingAgain,
    },
    {
      id: 'rewind-from-the-remote',
      title: 'A rewind from the remote is applied like one at the host: the same confirm step, a hidden part, and the chat carries on from the rewind',
      needsBackend: true,
      run: rewindFromTheRemote,
    },
    {
      id: 'session-pictures-only-of-the-chat',
      title: "The remote is shown pictures only of the chat's own sessions: never the user's, an outside program's, or another chat's",
      needsBackend: true,
      run: sessionPicturesOnlyOfTheChat,
    },
    {
      id: 'scheduled-chats-from-the-remote',
      title: 'The remote lists scheduled chats, pauses, resumes and runs one now, and cannot create or change a schedule',
      needsBackend: true,
      run: scheduledChatsFromTheRemote,
    },
    {
      id: 'host-needs-unlock-after-restart',
      title: 'After a restart the host reports it needs an unlock, naming the locked trusted vault and refusing New chat, until someone unlocks it there',
      needsBackend: true,
      run: hostNeedsUnlockAfterRestart,
    },
    {
      id: 'host-off-shows-last-seen',
      title: 'With the host off the remote hears only that it is away and when the relay last saw it',
      needsBackend: true,
      run: hostOffShowsLastSeen,
    },
    {
      id: 'free-plan-cannot-pair',
      title: 'Pairing is refused on the Free plan, with plain words, one See plans link and no price',
      needsBackend: true,
      run: freePlanCannotPair,
    },
    {
      id: 'lapsed-plan-stops-and-resumes',
      title: 'When the paid plan ends the pairing stops but is kept, and works again on renewal',
      needsBackend: true,
      run: lapsedPlanStopsAndResumes,
    },
    {
      id: 'notification-lookup-beside-the-app',
      title: "A notification's lookup joins with the pairing's credential, reads only the question, and never replaces the phone app's session",
      needsBackend: true,
      run: lookupBesideTheApp,
    },
    {
      id: 'host-pushes-through-the-server',
      title: 'A question waiting at the host makes the server push to the paired phone, and a token APNs refuses is dropped',
      needsBackend: true,
      run: hostPushesThroughTheServer,
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
