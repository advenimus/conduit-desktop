// Phones paired to a host, run as remotes. Each scenario runs the real relay service against the
// local Appwrite. Pairing scenarios run the app's own Pair your phone with the stand-in phone, and the
// chat scenarios then use the phone's link to the host's chats; the relay-only scenarios write
// pairing rows as the service and use a probe in the host device's main process. Checks still
// pending wait for the changes that build them.

import crypto from 'node:crypto';
import { endSessions, passwordSession, relayToken, relayTokenForSession } from '../lib/backend.mjs';
import { stackEnv } from '../lib/appwrite-stack.mjs';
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
import { fullAutoLockFromTheRemote, rewindFromTheRemote, scheduledChatsFromTheRemote, sessionPicturesOnlyOfTheChat } from '../lib/pairing-phone-scenarios.mjs';
import { pickModelEffortModeAndReach } from '../lib/pairing-picker-scenarios.mjs';
import { chatActionsFromTheRemote } from '../lib/pairing-chat-action-scenarios.mjs';
import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { olderPhoneHearsNoList, waitingOnThePhone } from '../lib/pairing-waiting-scenarios.mjs';
import { phoneChatNamedAfterFirstMessage } from '../lib/pairing-chat-name-scenarios.mjs';
import { hostPushesThroughTheServer, lookupBesideTheApp } from '../lib/pairing-push-scenarios.mjs';
import { freePlanCannotPair, hostNeedsUnlockAfterRestart, hostOffShowsLastSeen, lapsedPlanStopsAndResumes } from '../lib/pairing-state-scenarios.mjs';

const NOTHING_WITHIN_MS = 500;
const SESSION_CLOSE = 4401;
const LINK_CLOSE = 4404;
const KEEP_FRESH_MS = 3_000;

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
  const annToken = await relayToken(ann, annLink.link);
  const bobToken = await relayToken(bob, bobLink.link);
  const device = await ctx.launchDevice('pa1');
  await ctx.flows.waitForScreen(device, 'auth');

  await joinRelayAsHost(device, relay.url, { token: annToken, ...annLink });
  const remote = await joinRemote(ctx, relay, { token: annToken, ...annLink });
  const stranger = await joinRemote(ctx, relay, { token: bobToken, ...bobLink });
  ctx.checkEqual((await relayHealth(relay)).sockets, 3, "the host, its remote and another user's remote on the same host id are on the relay");
  ctx.step("host probe, the user's remote and another user's remote joined the relay with their relay tokens");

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
  ctx.checkEqual(await relayAnswer(relay.url, { token: bobToken, ...annLink }), 401, "another user's token for their own link does not open this user's link");
  const bobAsksForAnns = await relayToken(bob, annLink.link).then(() => 'token', (err) => err.code);
  ctx.checkEqual(bobAsksForAnns, 'P0002', "the server gives no user a token for another user's link");
  ctx.step('frames never cross users, and no user joins a link that is not theirs');

  await leaveRelay(device);
  await ctx.waitFor(async () => (await relayHealth(relay)).sockets === 2, { timeoutMs: 5_000, label: 'the host probe leaves the relay' });
  ctx.step('host probe left the relay');
}

/** A JWT for the account session: what the relay must never take, and never be shown. */
async function accountJwt(sessionSecret) {
  const env = stackEnv();
  const res = await fetch(`${env.APPWRITE_ENDPOINT}/account/jwts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-appwrite-project': env.APPWRITE_PROJECT_ID, 'x-appwrite-session': sessionSecret },
    body: '{}',
  });
  if (!res.ok) throw new Error(`Could not mint a JWT (HTTP ${res.status})`);
  return (await res.json()).jwt;
}

async function relayNeedsARelayToken(ctx) {
  const relay = await startScenarioRelay(ctx);
  const ann = await ctx.createUser('pro');
  const freeUser = await ctx.createUser('free');
  const bob = await ctx.createUser('pro');
  const link = await pairedLink(ctx, ann);
  const removed = await pairedLink(ctx, ann, { status: 'removed' });
  const freeLink = await pairedLink(ctx, freeUser);
  const bobLink = await pairedLink(ctx, bob, { host: link.host });
  const { sessionSecret } = await passwordSession(ann);
  const token = await relayTokenForSession(sessionSecret, link.link);

  const answers = {
    noToken: await relayAnswer(relay.url, { ...link }),
    notAToken: await relayAnswer(relay.url, { token: 'not-a-token', ...link }),
    forged: await relayAnswer(relay.url, { token: `${token.slice(0, -4)}AAAA`, ...link }),
    accountJwt: await relayAnswer(relay.url, { token: await accountJwt(sessionSecret), ...link }),
    freePlan: await relayAnswer(relay.url, { token: await relayToken(freeUser, freeLink.link), ...freeLink }),
    removedLink: await relayAnswer(relay.url, { token: await relayTokenForSession(sessionSecret, removed.link), ...removed }),
    otherUsersLink: await relayAnswer(relay.url, { token: await relayToken(bob, bobLink.link), ...link }),
    otherHost: await relayAnswer(relay.url, { token, link: link.link, host: crypto.randomUUID() }),
    valid: await relayAnswer(relay.url, { token, ...link }),
  };
  ctx.checkEqual(
    answers,
    { noToken: 401, notAToken: 401, forged: 401, accountJwt: 401, freePlan: 403, removedLink: 404, otherUsersLink: 401, otherHost: 404, valid: 'open' },
    'the relay lets in only a relay token the server signed for that live link of a user with pairing',
  );
  ctx.step("no token, a malformed or forged one, or the account's own JWT: 401; Free plan: 403; removed or wrong-host link: 404; another link's token: 401; valid: open");

  await endSessions(ann.id);
  const minted = await relayTokenForSession(sessionSecret, link.link).then(() => 'token', () => 'refused');
  ctx.checkEqual(minted, 'refused', 'a signed-out session can mint no relay token');
  ctx.step('after the user signs out everywhere, the device can get no fresh relay token');
  const health = await relayHealth(relay);
  ctx.checkEqual([health.status, health.sockets], ['ok', 0], 'refused links leave nothing open on the relay');
}

/** Sends `remote` a fresh relay token every few seconds while `mint` can make one; returns a stop. */
function keepFresh(ctx, remote, mint) {
  const timer = setInterval(() => void mint().then((token) => remote.refresh(token), () => {}), KEEP_FRESH_MS);
  ctx.onClose('fresh relay tokens', () => clearInterval(timer));
  return () => clearInterval(timer);
}

async function relayNeedsFreshTokens(ctx) {
  // Links must prove themselves every 8 s here rather than every five minutes.
  const relay = await startScenarioRelay(ctx, { RELAY_SESSION_MAX_MS: '8000', RELAY_REFRESH_INTERVAL_MS: '1000', RELAY_EXPIRY_GRACE_MS: '1000' });
  const ann = await ctx.createUser('pro');
  const bob = await ctx.createUser('pro');
  const stale = await pairedLink(ctx, ann);
  const kept = await pairedLink(ctx, ann);
  const gone = await pairedLink(ctx, ann);
  const bobs = await pairedLink(ctx, bob);
  const annSession = await passwordSession(ann);
  const bobSession = await passwordSession(bob);
  const tokenFor = (session, l) => () => relayTokenForSession(session.sessionSecret, l.link);

  const unrefreshed = await joinRemote(ctx, relay, { token: await tokenFor(annSession, stale)(), ...stale });
  const refreshed = await joinRemote(ctx, relay, { token: await tokenFor(annSession, kept)(), ...kept });
  const removedLater = await joinRemote(ctx, relay, { token: await tokenFor(annSession, gone)(), ...gone });
  const bobRemote = await joinRemote(ctx, relay, { token: await tokenFor(bobSession, bobs)(), ...bobs });
  keepFresh(ctx, refreshed, tokenFor(annSession, kept));
  keepFresh(ctx, bobRemote, tokenFor(bobSession, bobs));
  ctx.step('four links, each held for 8 s on one token; one of ann\'s and bob\'s send a fresh token every few seconds');

  await ctx.waitFor(() => refreshed.controls().filter((c) => c.type === 'session').length >= 2, { timeoutMs: 10_000, label: 'the relay accepts a fresh token' });
  await ctx.updateRows('pairings', { status: 'removed' }, { id: gone.link });
  removedLater.refresh(await tokenFor(annSession, gone)());
  const cut = await Promise.race([removedLater.whenClosed(), ctx.sleep(5_000).then(() => null)]);
  ctx.checkEqual(cut?.code, LINK_CLOSE, 'a fresh token minted after the removal closes that open link with 4404');
  ctx.step('a pairing removed on the server: the next fresh token closed its open link with 4404');

  const closed = await Promise.race([unrefreshed.whenClosed(), ctx.sleep(20_000).then(() => null)]);
  ctx.checkEqual(closed?.code, SESSION_CLOSE, 'the link that sent no fresh token is closed with 4401 once its hold ends');
  ctx.checkEqual([refreshed.closedWith(), bobRemote.closedWith()], [null, null], 'the links that sent fresh tokens stay open past the first hold');
  ctx.step('the hold ended: the link without a fresh token closed with 4401, the refreshed ones stayed');

  await endSessions(bob.id);
  const minted = await tokenFor(bobSession, bobs)().then(() => 'token', () => 'refused');
  ctx.checkEqual(minted, 'refused', 'a signed-out device can mint no fresh token');
  const revoked = await Promise.race([bobRemote.whenClosed(), ctx.sleep(15_000).then(() => null)]);
  ctx.checkEqual(revoked?.code, SESSION_CLOSE, "a signed-out user's open link is closed with 4401 once its hold ends");
  ctx.checkEqual(refreshed.closedWith(), null, "another user's link stays open");
  ctx.step("signing out everywhere closed that user's open link within one hold, and only theirs");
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
      id: 'relay-needs-a-relay-token',
      title: "The relay refuses a link without a relay token the server signed for it (never the account's own JWT), a plan without pairing, or a link that is not the live link of that user and host",
      needsBackend: true,
      run: relayNeedsARelayToken,
    },
    {
      id: 'relay-needs-fresh-tokens',
      title: 'The relay closes a link that sent no fresh relay token in time, keeps a refreshed one, cuts one whose fresh token shows it removed, and drops a signed-out user',
      needsBackend: true,
      run: relayNeedsFreshTokens,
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
      id: 'pick-model-effort-mode-and-reach',
      title: "The remote picks a new chat's model and effort, and changes a chat's effort, mode and reach, with the desktop's own choices and checks",
      needsBackend: true,
      run: pickModelEffortModeAndReach,
    },
    {
      id: 'chat-actions-from-the-remote',
      title: "The remote is told New chat's and a chat header's words by the host, names, pins, archives, searches and continues a chat, each through the desktop's own functions",
      needsBackend: true,
      run: chatActionsFromTheRemote,
    },
    {
      id: 'waiting-messages-on-the-phone',
      title: "The phone and the host's window show one list of waiting messages: either adds and removes, the phone's Send now stops the reply and sends one alone, and its Stop holds the list on both",
      needsBackend: true,
      run: onProviderStandIns(waitingOnThePhone),
    },
    {
      id: 'older-phone-hears-no-list',
      title: 'A phone from before waiting messages hears nothing of them: refused while a reply runs, and its message to a chat with held ones goes alone and leaves them held',
      needsBackend: true,
      run: onProviderStandIns(olderPhoneHearsNoList),
    },
    {
      id: 'phone-chat-named-after-first-message',
      title: 'A chat the remote starts is named after its first message at the host: chats.changed is pushed and chats.list carries the name, and a name the remote gives meanwhile wins',
      needsBackend: true,
      run: phoneChatNamedAfterFirstMessage,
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
      id: 'full-auto-lock-from-the-remote',
      title: 'While Full auto is locked the remote is offered the other two modes and can neither pick nor allow it; allowed at the host it can, and locked again it cannot at once',
      needsBackend: true,
      run: fullAutoLockFromTheRemote,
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
      title: 'The host pushes only while the user is away: nothing while at it, a held question when the screen locks; the server pushes and drops a token APNs refuses',
      needsBackend: true,
      run: hostPushesThroughTheServer,
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
