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

## Known risk: a real phone

The phone path still runs on the driver's timers (100 s, then 90 s) and the host's own pushes, so it
can hit the same case. The phone run of 2026-12-08 15:12 shows how little room it had: the second
question's push came 3 s before a look opened (210.1 against 213-223), and the always-ask push 6 s
after one closed (311.1 against 289-305). It passed. Whether a forwarded notification also stays out
of the list on a real phone is not known: only the simulator was checked.

Not fixed, because no change to the phone path can be proven without running it on the phone. A cheap
fix to try with the phone at hand:

1. The test marks each wait with `XCTContext.runActivity(named: "want-<name>")`, which shows in the
   xcodebuild log on this Mac.
2. `phone-check.sh` watches that log, as it already does for the lock test, and touches
   `<dir>/want-<name>`.
3. The driver, given a flag `phone-check.sh` sets, asks the second and always-ask questions on those
   files instead of its timers, and answers the first question only after `want-first-answered`.
4. The test cannot read `<name>-sent` on a phone, so it waits a fixed time for the push instead.

The "answered" push after Once comes from the host the moment the phone answers, while that look may
still be open. The test cannot hold it back; on a phone it replaces the question's notification by
its collapse id.
