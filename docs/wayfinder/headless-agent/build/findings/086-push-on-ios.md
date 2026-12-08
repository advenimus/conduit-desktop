# 086 findings: push on iOS

Spike for ticket [086](../issues/086-spike-push-on-ios.md). Gates [097](../issues/097-push-with-press-and-hold.md) (Push with press and hold) under owner decision D17 (three fixed texts, never naming the host, the chat or the work; press and hold fetches the real question from the host; an answered one shows "Already answered").

Measured on the owner's iPhone 18 Pro (iOS 27, UDID `00008160-000C590222800036`) with a Debug build installed beside the App Store app as "Conduit Dev" (`com.conduitapp.ios.dev`), against this Mac's local Appwrite 2.3.0 (project `conduit-dev`), a local relay, and a real desktop host run by the live harness from the integration checkout. Production was never contacted. Every timing below comes from the phone probe's reports (`086-probe/`), stamped by the phone's clock and the Mac's; both clocks are network-synced, so sub-second numbers carry roughly 50 ms of skew.

## Short answer

| Question | Answer |
|---|---|
| Can a notification extension fetch the question from the host with the pairing keys? | **Yes, easily.** The service extension read the pairing keys from the shared Keychain group, minted a JWT, joined the relay, opened a Noise session and got the answer to `question.get` in **54 to 65 ms**, using **3.5 MB** of memory against a limit of about **165 MB** on this phone. Time and memory are not the constraint (verified, phone) |
| How does it get the keys? | The pairing keys already live in their own Keychain group, `<team>.com.conduitapp.ios.pairing`, `afterFirstUnlockThisDeviceOnly`; both extensions carry only that group (verified, signed entitlements). **But the relay also asks for an Appwrite JWT, and an extension has no account session to mint one.** The spike copied the session into the pairing group to measure; the shipped design must choose (below). This is the main open decision for 097 |
| Which protection class works while locked? | `afterFirstUnlockThisDeviceOnly`, the class the pairing keys already use, is readable while locked after the first unlock since boot (Apple's documented meaning; assumed here). **The locked-phone run on the device still needs the owner** (see "Still to run"); every phone result above was with the phone unlocked |
| Do APNs sandbox pushes sent through Appwrite Messaging arrive? | **Yes.** Through the local Appwrite's APNs provider pushes reached the phone in **0.14 to 0.17 s** with the app not running and 0.3 to 0.4 s to the open app; Appwrite marked each message `sent` within 0.54 s (verified, phone) |
| But | **Appwrite's APNs adapter never sets `mutable-content`, nor a collapse id, nor the real `apns-priority` header** (verified in the source the running 2.3.0 image ships). So a push sent through Appwrite never runs the service extension. Press and hold (the content extension, chosen by the push's `category`, which Appwrite does send) works with Appwrite pushes |
| How does Realtime behave through background and foreground? | Foreground: every event, median 17 ms. Suspended: nothing arrives; back within minutes, the held events arrive at once; after about 12 minutes iOS had ended the app and those events were gone. Realtime cannot tell a backgrounded phone anything; push must (verified, phone; locked phone pending) |

## 1. The extension, the keys and the JWT

### What was built (kept for 097)

- `ConduitNotificationService` (service extension) and `ConduitNotificationContent` (content extension, category `conduit.agent`), embedded in the app; XcodeGen targets in `project.yml`.
- `ConduitNotificationShared/WaitingQuestionFetch.swift`: opens one `HostLink` per paired host, sends `question.get` (with a request id) or `chats.list` (without), collects the questions or `already_answered`, then stops every link. `NotificationQuestionLookup.swift` wraps it with the Keychain read and the JWT, and times each step.
- `ConduitiOS/Core/Pairing/PairingKeychain.swift`, `URLSessionRelaySocket.swift`, `MainRelayClock.swift` are compiled into both extensions unchanged; the packages `ConduitPairing` and `ConduitChats` are linked (no GRDB, no Appwrite SDK).
- Each extension's entitlements hold only `$(AppIdentifierPrefix)$(CONDUIT_APP_ID).pairing`, never the app's own group, as D17 asks.

### Measured on the phone (service extension, phone unlocked, app open)

| Step | Time from the extension starting |
|---|---|
| Keychain read (1 pairing, session present) | 2 to 3 ms |
| JWT minted (one `POST /v1/account/jwts` over URLSession) | 31 to 46 ms |
| Relay joined, host up, Noise session open | 52 to 63 ms |
| Answer to `question.get` | 54 to 65 ms |
| Push sent on the Mac to the extension running | about 0.3 to 0.4 s |

- Memory: the extension's footprint stayed at **2.2 to 3.6 MB**; `os_proc_available_memory()` reported **165 MB** still available, so the limit on this phone is about 168 MB, far above the 24 MB often quoted for older iOS (measured; Apple documents no number).
- Time: the whole lookup took under 0.1 s of the roughly 30 s the system gives a service extension (`serviceExtensionTimeWillExpire`); it never fired.
- `question.get` for a question the host no longer waits on answered `already_answered` (the first try, after the agent's call had timed out at the host), so "Already answered" needs nothing new from the host.

### The JWT is the open decision

The relay checks an Appwrite JWT on every connection (`docs/RELAY.md`). The app mints it from the account session, which lives in the app's own Keychain group (`KeychainSessionStore`, `com.conduit.session`). An extension cannot reach that group, so on its own it cannot mint a JWT and cannot join the relay. Options for 097:

1. **Share the account session with the extensions** (what the spike did, as `SpikeSharedSession`, an item in the pairing group). Works, 30 to 45 ms. Cost: the extensions, and the pairing group, then hold a full account session, which is more than "only the keys it needs" (D17). Needs an owner call.
2. **A narrower relay credential.** The server issues a per-pairing token that only lets that phone join that one link as `remote` (the relay checks it instead of a JWT for that role). Keeps D17's "only the keys it needs", but is a server and relay change.
3. **A JWT handed over by the app.** Appwrite JWTs last at most an hour (`duration` up to 3600 s), and the app is not running when a push comes, so this fails for any push more than an hour after the app last ran. Not viable alone.

Recommendation: option 2 if the server change is acceptable; otherwise option 1, recorded as an owner decision.

### One socket per side: the extension kicks the app off the link

The relay keeps one socket per side of a link and closes the older one with `4409` (`docs/RELAY.md`). The relay log during the test shows exactly that: the service extension's join closed the app's own open link with `4409`. The app's `HostLink` treats `4409` as "replaced" and **stops that host for good until the app restarts** (`HostLink.stoppedState`, `RelayPolicy` code 4409 `stop: true`). So once 097 ships, every push that the extension handles while the app holds a link would silently cut the app's chats with that host.

097 must change one side: let the relay hold more than one remote socket per link (for example keyed by a connection id the phone picks), or have the extension skip the fetch while the app holds the link, or make the app treat `4409` as "join again later" when the newer socket is its own extension. The first is the cleanest; it is a relay change.

## 2. Pushes through Appwrite Messaging

- Provider: `POST /v1/messaging/providers/apns` on the local stack, `sandbox: true`, topic `com.conduitapp.ios.dev`, with the owner's auth key. The app files its device token as a push target (`POST /v1/account/targets/push`, provider `apns-sandbox`); a message to the user's id reaches every target.
- Arrival: message created at T, the phone app's `willPresent` at T + 0.37 s; Appwrite's own status said `sent`, `deliveredTotal: 1`, no errors.
- What Appwrite 2.3.0 puts in the APNs request (read from `vendor/utopia-php/messaging/src/Utopia/Messaging/Adapter/Push/APNS.php`, `utopia-php/messaging` 2.5.0, inside the running `appwrite/appwrite:2.3.0` image):
  - `aps.alert.title`, `aps.alert.body`, `aps.category` (from `action`), `aps.badge`, `aps.sound`, `aps.content-available`; custom `data` goes under `aps.data` (the phone reads it there).
  - Never `mutable-content`: the service extension does not run for these pushes.
  - Never `apns-collapse-id` or `apns-expiration`: a later push cannot replace an earlier one.
  - `apns-push-type` is always `alert`; `priority` is written into the JSON body under `headers`, not sent as the `apns-priority` HTTP header, so it has no effect.
- Consequence for D17: with Appwrite as the sender, the three texts and the `category` (press and hold) work; anything that needs the service extension (checking "already answered" before showing, removing the stale one) needs a sender that sets `mutable-content`. Either the `api` function talks to APNs itself (a provider token signed with the key, HTTP/2 to APNs; about 60 lines), or Appwrite's adapter gains the field upstream.

### Taking a stale notification away (D17)

Tried on the phone with direct pushes (the app open):

- **The service extension can see and remove delivered notifications.** An "answered" push for a question found the 2 earlier notifications about it among the 5 delivered and removed them (`getDeliveredNotifications` then `removeDeliveredNotifications`, 9 ms). The "answered" push itself is still shown: without Apple's filtering entitlement (`com.apple.developer.usernotifications.filtering`, granted on request) a service extension cannot drop its own notification, so it can only turn it into an "Already answered" line.
- **`apns-collapse-id` replaces in place.** A second push with the same collapse id replaced the first in Notification Center (the delivered count did not grow). Appwrite cannot send a collapse id (above).
- So "goes away once answered anywhere" needs, at the least, an "answered" push that sets `mutable-content` (or a collapse id) from a sender other than Appwrite's adapter. Asking Apple for the filtering entitlement would let it vanish entirely.

### Arrival with the app not running

Three Appwrite pushes ("needs", "replied", "done") sent while the Debug app was not running were delivered (the notification's own date, read later by the service extension) **142 to 168 ms** after the Mac created the message. With the app open, the app saw them 0.28 to 0.66 s after sending.

## 3. Realtime through background and foreground

The probe subscribed to the `account` channel with the app's own SDK (`Realtime`, JWT sign-in, as `RealtimeAuth` does) and the Mac changed the user's prefs every 10 s with a number and a send time.

| Phase | What happened |
|---|---|
| Foreground, phone unlocked (about 55 minutes over three launches) | 318 events, none missed. Delay median 17 ms, p95 70 ms, worst 637 ms. No socket drops |
| App in background about 4 minutes (another app in front, phone unlocked) | The app was suspended; no event arrived while away. The socket was **not** closed: on return all 25 events came at once (delays from 6 s up to 247 s), in order, none lost, no reconnect |
| App in background about 12 minutes | iOS had **ended the app**. On return it launched fresh, signed in and subscribed again; the 77 events in between never arrived (Realtime does not replay) |
| Phone locked | Owner run pending (see "Still to run") |

What this means for the phone:

- Realtime is a foreground tool. A suspended app hears nothing; a short absence gives a late burst, a longer one gives nothing at all.
- On every return to the foreground the app must read the current state again (`chats.list`, `host.summary`) and not trust that Realtime told it everything.
- Anything the user must learn while the app is away (a question waiting) must come by push. The relay link behaves the same way as Realtime here: it is a socket of a suspended app.

## Still to run with the owner at the phone

These need a person: the phone locked, a press and hold, a restart. Everything is scripted; the run waits for each step on its own.

1. On the Mac: `086-probe/bring-up.sh` (phone unlocked; about 3 minutes; pairs the phone with a fresh host through the kept account and makes a question wait), then `086-probe/owner-session.sh`.
2. The owner: open Conduit Dev for 30 s; lock the phone and leave it 3 minutes (pushes arrive); press and hold the newest "Your agent needs you" and note what shows; wait 15 s and press and hold it again (it should say "Already answered"); unlock and open Conduit Dev for 30 s.
3. Optional, before-first-unlock: restart the phone and leave it locked; send one direct push. The pairing keys are `afterFirstUnlockThisDeviceOnly`, so the extension is expected to fail its Keychain read until the first unlock (assumed; to confirm).
4. `086-probe/tear-down.sh` afterwards (`--all` also drops the kept account and the spike's API key).

What it answers: whether the service extension reads the keys and reaches the host while the phone is locked (expected yes, after first unlock), whether press and hold on the lock screen runs the content extension without Face ID, and Realtime while locked.

## What 097 must know

- Decide the relay credential for the extensions (section 1) and the one-socket clash (section 1) before building; both need relay or server changes or an owner decision.
- Pick the sender: Appwrite's adapter is fine for the three texts and the `category`; "already answered" handling needs `mutable-content` or a collapse id, so a direct APNs sender (or an upstream Appwrite change).
- The local API key made by `setup-local.ts` has no messaging scopes (`providers.*`, `messages.*`, `targets.*`); a server-side sender needs them or its own key.
- Release builds: the extensions are embedded in every configuration now, so a Release archive needs App IDs and profiles for `com.conduitapp.ios.notification-service` and `.notification-content`, and the App Store App ID needs the Push Notifications capability (only the phone Debug build carries `aps-environment` today).
- Press and hold shows the question's agent, tool and summary. Whether the system lets that open on the lock screen without Face ID (the phone's Show Previews setting decides what a locked phone shows) is untested until the owner run, and whether it should is a D17 privacy call.
- Kept for 097 on the iOS branch: the two extension targets, `WaitingQuestionFetch`, `NotificationQuestionLookup`, `ExtensionEndpoint`, the Conduit Dev identity in `project.yml`, and `scripts/debug-dev-server-plist.sh`. Throwaway: everything marked `PUSH SPIKE`.

## Left on this Mac and the phone

- Local Appwrite (`conduit-dev` only): the APNs sandbox provider `apns-sandbox` holding the owner's auth key, and the Apple platform `com.conduitapp.ios.dev` (also added to `setup-local.ts`). Both kept for 097. The spike's API key and accounts were removed.
- The phone: "Conduit Dev" stays installed for 097 and the owner run. The App Store app was never touched.
- Probe state and run logs: `~/.conduit-dev/push-spike/` (mode 700; `run1-probe.jsonl`, `run1-relay.log`, `probe.jsonl`).

## Owner actions in this spike

1. Created the APNs auth key and saved it at `~/.config/conduit-dev/apns/` (done).
2. Signed in to Xcode with the developer account, so the App ID `com.conduitapp.ios.dev` with Push Notifications and its profile could be made (done).

## Odd things found on the way

- **The Appwrite SDK's HTTP client stalls on the phone.** In the Debug build on the phone, the app's own `Account.createJWT()` and other SDK calls often wait the SDK's full 30 s and fail with `HTTPClientError.deadlineExceeded`, while the same calls over URLSession from the same app answer in 5 to 30 ms. Back to back calls fail more often than calls after 10 s idle. It made sign-in on the phone fail ("The operation couldn't be completed. (AsyncHTTPClient.HTTPClientError error 1.)") and made pairing from the phone fail with "could not confirm your account" or hang on "Connecting to the host". Not seen on the simulator. Not fixed here (outside the spike); 097 and any phone work hit it. The spike paired through a URLSession JWT instead.
- **On a phone the Debug pairing screen's paste field cannot be focused**: the camera view takes its taps. The spike's UI test hands the code in through the launch environment instead (throwaway).
- **The Debug build registers the same `conduit` link scheme and document type as the App Store app.** The phone Debug build now uses `conduit-dev` (`CONDUIT_URL_SCHEME`), so the owner's `conduit://` links keep opening the App Store app; the dev build therefore does not answer `conduit://` links.
- **Embedding extensions next to the app's Info.plist script made a build cycle**; the app's Debug dev server script now runs after the embed step (`postBuildScripts`), and the extensions run the same script (`scripts/debug-dev-server-plist.sh`).
