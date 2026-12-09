# 097 run tooling: the push test's desktop host

Not shipped. The host side of `ConduitiOSUITests/PushLiveUITests.swift` in the iOS repo.

| File | What it is |
|---|---|
| `bring-up.sh <dir> [<simulator udid> \| phone]` | Relay on port 8097 behind the local stack's proxy, then `host-driver.mjs` |
| `host-driver.mjs` | A real host and the push story (see its header) |
| `tear-down.sh <dir>` | Stops what `bring-up.sh` started |
| `phone-check.sh [<phone udid>]` | The whole check on a real phone, ending with the lock-screen test |

Simulator runs go through `../101-run/run-suite.sh push <udid>`.

## A push during an open look

A push that lands while a notification's look (press and hold, or View) is open goes into that look:
iOS calls the content extension's `didReceive` again with the new notification, and on an iOS 27.2
simulator that notification never reaches Notification Centre's list. A test that looks at "the
newest notification" afterwards finds an older one. Proof from the 2026-12-09 simulator log:
SpringBoard logged "forwarding request EBE8-6DCD to a presented long look" 4 s after a look opened,
and EBE8-6DCD was never inserted into the list.

On a simulator the driver now sends every push after the first only once the test asks for it
(`want-<name>`) while no look is open, and writes `<name>-sent`. Four runs after the change (two on an
iPhone simulator, two on an iPad simulator) had no forwarded push.

### Why the simulator passed before iOS commit 4248089

The race was always there; the timing hid it. Push times from the driver log against the test's open
looks (View tapped, or press and hold, to Home pressed), in seconds from the test's start:

| Run | Push | Looks open around it |
|---|---|---|
| Pass, 2026-12-08 15:00 (before 4248089) | always-ask, t=303.8 (Once + 92 s) | 252-256 and 278-291 (Once + 40..44 s and + 66..79 s); the next began after the push |
| Fail, 2026-12-09 00:11, iPhone (after) | always-ask, t=332.2 (Once + 92 s) | 283-286 and 327-340 (Once + 42..45 s and + 86..99 s): inside |
| Fail, 2026-12-08 23:52, iPad (after) | second question, t=212.3 | 202-216: inside |

4248089 added a banner wait of up to 12 s and a swipe-up to every look attempt, so the gap between
looks after Once grew from 26 s to 44 s, and the second look moved onto the driver's always-ask push.
With timers each look stays open 4 to 16 s of every 26 to 60 s, so the chance of a hit was never zero.

## A phone asks through the xcodebuild log

A phone's test cannot reach this Mac's files, so each signal there (`paired`, `looked`,
`want-<name>`, `locked`) is an `XCTContext` activity named `conduit-signal <name>`, which shows as a
line in the xcodebuild log. `phone-check.sh` pipes that log through a reader that touches
`<run>/<name>` and notes the time in `<run>/signals.log`. The driver has no timers left: on a phone and
a simulator alike it answers the first question on `want-first-answered`, asks the second and
always-ask questions on `want-second` and `want-always`, asks the locked question on `locked` and
answers it on `want-lock-answered`. A phone's test cannot read `<name>-sent`, so it gives each push
15 s to come through APNs; a phone's first question also waits for its push registration.

## The owner's iPad, 2026-12-09

Three things stopped the iPad (iPad Air 11-inch, M3) in turn:

1. **The host's pair dialog went away (09:38 run).** The iPad showed the code and waited for the
   host, which never confirmed. The run's host renderer was served by the harness's Vite, which
   watched the checkout it ran from. At 09:38:44 a merge into that checkout rewrote
   `relay/tsconfig.json`; Vite logged "changed tsconfig file detected ... forcing full-reload", the
   host's main log shows "Renderer reloaded", and the reload dropped the open pair dialog while the
   main process went on pairing. The driver waits for the dialog to show the code, so it waited until
   the test gave up. Touching `relay/tsconfig.json` under the harness's Vite reproduces it (a
   `full-reload` message to the page). Since `a8085c9e` the run's Vite watches nothing.
2. **The pull-down opened Spotlight (09:53 run).** The needs-you push arrived (its banner is in the
   screen recording), but the test's pull-down a fifth of the way across the top opened Spotlight. A
   probe on the iPad opened Notification Centre 4 times of 4 from a tenth across, fast or slow, and
   never from a fifth across or from the very top edge. iOS commit `90dd550` pulls from a tenth across.
   With both fixes the main test passed (10:06 run): pairing, press and hold, the answer at the host,
   Once from the notification (the host's action log: `ran:once`) and always-ask offering only Open
   Conduit, each step on the test's own signal.
3. **The locked screen hid the text (10:12 run).** The lock question's push reached the locked iPad as
   "Conduit Dev  Notification": its Show Previews is When Unlocked, so, as D24 (d) asks, nothing of
   the text shows, and press and hold would ask for Touch ID. The lock test needs Show Previews set to
   Always on the device; a reinstall resets the app's own setting, so it is the device-wide one. The
   test now fails saying so. After a test on a locked device xcodebuild waits for an unlock, so
   `phone-check.sh` stops a finished test's xcodebuild after 60 s.

D17's removal of an answered question's notification by the service extension is not shown apart
from the collapse id: Notification Centre held one Conduit row after each answered push, which either
explains, and the run kept no extension log.

The "answered" push after Once comes from the host the moment the phone answers, while that look may
still be open. The test cannot hold it back; on a phone it replaces the question's notification by
its collapse id.
