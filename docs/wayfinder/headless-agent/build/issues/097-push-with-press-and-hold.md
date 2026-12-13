# 097: Push with press and hold

**What to build:** Decided by the owner on 2026-12-03: see D17 in the build README. Only three push messages are sent: "Your agent needs you", "Your agent replied" and "Your agent is done". They never name the host, the chat or the work. Press and hold fetches the real question from the host; an already answered one shows "Already answered".

**Blocked by:** 086 (Spike: push on iOS), 094 (Approve from the phone)

**Findings:** [086-push-on-ios.md](../findings/086-push-on-ios.md). Before building, settle: how the extensions get a relay credential (the JWT), the one-socket-per-side clash with the app's own link, and that Appwrite's APNs sender never sets `mutable-content` or a collapse id.

**Status:** done; owner or hardware step left: production push setup and TestFlight check

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (Apple push certificates, iOS device)

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green. (Mostly; the app glue tests in `ChatsStoreTests` came right after the code.)
- [x] Server: push texts are only the three fixed messages. (`appwrite/tests/unit/push-notification.test.ts`, `push.test.ts`; the phone's service extension also enforces them, `PushNoteTests`.)
- [x] iOS package tests: press and hold fetches the question; an answered one shows "Already answered". (`NotificationLookTests`, `HostLinkLookupTests`; on the simulator and on the owner's phone by `PushLiveUITests`.)
- [x] Merged to the private integration branch, tests green, type check and build pass.

## How it was built (D24, decided by default on 2026-12-08)

- **(a) Lookup credential.** `pairing_push_register` (the phone, per pairing) keeps the APNs token and the wanted kinds in `pairing_push` (no client access) and hands back a 30-day credential the server signs with Ed25519 (`CONDUIT_LOOKUP_SIGNING_KEY`): claims user, host, link, expiry. The relay checks it with the public half alone (`RELAY_LOOKUP_PUBLIC_KEY`, no secret on the relay) and lets the lookup join only while that link's host is on the relay; the host's own socket carries the session, plan and live-link checks, so a removed pairing or lapsed plan leaves nothing to reach. The extensions keep the credential in the pairing Keychain group beside the link keys and never hold the account session.
- **(b) One socket per side.** A lookup is a third place on a relay link (`role=lookup`), never the remote's. Its frames reach the host on the host's one socket behind a lane byte (`0x80`); the host runs a separate session for it that serves only `question.get`, without `call` or `offer`. Picked over relay-side multi-remote keys (the host would still replace its single session on the extension's handshake) and over the app treating `4409` as "join later" (the app's session would still be cut on every push).
- **(c) Direct APNs.** `push_send` (the host) sends through APNs HTTP/2 with an ES256 provider token (reused 40 minutes), `mutable-content`, a collapse id per question and per chat, `apns-priority` 10 (5 for `answered`, passive, no sound), sandbox or production by `CONDUIT_APNS_ENVIRONMENT`. Sent after commit, 60 a minute per account, tokens APNs refuses are dropped. Only the three fixed texts; the phone's service extension enforces them too.
- **(d) Locked phone.** Press and hold follows the phone's Show Previews setting; no extra hiding.
- When the host pushes: `needs` as each question starts waiting, `answered` when one it told is answered, `replied` when a turn ends after a message the phone sent or a chat it started, `done` once, when a scheduled run's own reply ends (later turns in that chat push like any chat's).
- `answered`: the service extension removes that question's other notifications and any earlier `answered` one; without Apple's filtering entitlement the `answered` push itself stays, replacing the question's notification quietly in place (same collapse id), and press and hold on it says "Already answered".

## Production setup (owner steps, not done)

1. Server: deploy the schema (`pairing_push` table) and function with `node appwrite/scripts/deploy.ts` and these function variables in the shell: `CONDUIT_LOOKUP_SIGNING_KEY` (a new Ed25519 key: `node -e "console.log(require('crypto').generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"`), `CONDUIT_APNS_KEY` (the team's `.p8`, its text or base64; secret), `CONDUIT_APNS_KEY_ID`, `CONDUIT_APNS_TEAM_ID` (`JBTB5G7DRQ`), `CONDUIT_APNS_TOPIC` (`com.conduitapp.ios`), `CONDUIT_APNS_ENVIRONMENT=production`.
2. Relay: set `RELAY_LOOKUP_PUBLIC_KEY` to the public half (`node -e "const c=require('crypto');console.log(c.createPublicKey(c.createPrivateKey({key:Buffer.from(process.argv[1],'base64'),format:'der',type:'pkcs8'})).export({format:'jwk'}).x)" <key>`) and restart it.
3. Apple, for a Release or App Store build: App IDs and provisioning profiles for `com.conduitapp.ios.notification-service` and `com.conduitapp.ios.notification-content` (their entitlements hold only the pairing Keychain group, which needs no portal setting; the extensions are embedded in every configuration, so a Release archive needs these); the Push Notifications capability on `com.conduitapp.ios`, then `aps-environment` `production` in the app's Release entitlements (today only the phone Debug build carries `aps-environment`); optionally ask Apple for `com.apple.developer.usernotifications.filtering`, then add it to the service extension's entitlements and set `ConduitNotificationFiltering` to true in its Info.plist so an answered question's notification vanishes.

## Proof (2026-12-08)

- Live `pairing` suite: all scenarios pass, with `notification-lookup-beside-the-app` and `host-pushes-through-the-server` (the local function reached the APNs sandbox; APNs refused the made-up token and the server dropped it).
- Simulator (iOS 27.2, pushes by `simctl`): the push shows only its fixed text, the look reads "verify-external-agent asks: local_shell_create" from a real host, then "Already answered" after the host answered, with the answered push taking the place of the first; a tap opens Chats on the host.
- Owner's iPhone, by automation only (`PushLiveUITests` through SpringBoard, Conduit Dev): a real APNs sandbox push from the host's question through the local server; press and hold fetched the question; after the host answered, the answered push replaced it and press and hold said "Already answered"; a tap opened Chats (behind Face ID). Passed.
- Not yet proven on the phone: press and hold on the locked phone (open; proven on a simulator, below). Runs so far: one found no notification on the lock screen (the only one was old, in the history); one passed but proved nothing, because pressing Home after the lock unlocked the phone inside its passcode grace period; one failed on a wrong check. The test now locks, presses nothing, and waits for a push to wake the lock screen. To run it: unlock the phone and run `docs/wayfinder/headless-agent/build/findings/097-run/phone-check.sh` (reinstalls Conduit Dev, pairs with a fresh host, runs the main story, then the lock-screen test last; leaves the phone locked).
- Run tooling: `findings/097-run/` (bring-up, host driver, tear-down).

## Once, Deny and Open chat (added 2026-12-08, spec section 17)

The content extension sets its buttons from the question it just read (`NotificationLook.actions`): a normal question its own Once and Deny (both `.authenticationRequired`, Deny also `.destructive`) and Open chat (`.foreground`; "Open Conduit" for a question outside a chat); an always-ask question only Open chat (D23); nothing once answered or unreachable. The app handles the buttons, never the extension, so the lookup credential still cannot answer: `ChatsHub.answer` joins the app's own link even while Chats is closed, fetches the question afresh and answers with its call and that fresh offer; it never allows an always-ask question this way. An action that launched the app waits for the account to be signed in again.

Proven: package tests (`NotificationActionsTests`, `ChatsHubNotificationAnswerTests`), app unit tests (`ChatsStoreTests`), Muter 100 percent on both parts; simulator and phone by `PushLiveUITests` (Once from the notification reached the host, its action log says ran:once from the phone; an always-ask question offered only Open Conduit and opened the app).

## Lock screen on a simulator (2026-12-08)

`testZOnTheLockScreenPressAndHoldStillAsksTheHost` passed on an iOS 27.2 simulator, run after the main story with the same host: the simulator locked by the private lock-button call, a `simctl` push woke the lock screen, the look there read "verify-external-agent asks: local_shell_create" (with Once, Deny and Open Conduit under it), the host answered that question, and the same look then said "Already answered". A simulator cannot prove what a locked phone protects: it has no passcode, so its lock is only the screen, and it does not apply Keychain data protection classes (assumed, not tested: the simulator has no Secure Enclave and its tests already note it does not enforce access control). That the extensions can read the pairing keys and credential while a real phone is locked (`afterFirstUnlockThisDeviceOnly`) stays proven only by the 086 phone run. A simulator also does not deliver through APNs (`simctl` hands the payload over directly, without the collapse id), and it opens the look through the notification's View button rather than a long press. The phone check (`findings/097-run/phone-check.sh`) remains the way to prove the lock screen on a phone.
