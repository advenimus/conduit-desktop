# Team refresh run tooling: a desktop host for the iOS open team vault checks

Not shipped. The host side of `ConduitiOSUITests/TeamLiveRefreshLiveUITests.swift` in the iOS repo
(branch `build/ios-team-refresh`).

| File | What it is |
|---|---|
| `teamrefresh-check.sh <udid> <derived data> <out dir>` | One run: takes the shared live lock, starts the driver, runs the UI test on the simulator, prints the results |
| `teamrefresh-driver.mjs <dir>` | The desktop side and its checks (see its header) |
| `teamrefresh-0*.png` | The phone's screens from the passing run on 2026-12-09 |

Build the iOS app for testing first (`xcodebuild build-for-testing -scheme ConduitiOS -derivedDataPath <derived data>`)
and have the local Appwrite up. The script resets the simulator's keychain, so no account is signed in; use a
simulator with no earlier run of the app, or erase it between runs.

## What it proves

1. With the team vault open on the phone, an entry the desktop renames, an entry it adds and an entry it
   deletes show in the phone's sidebar without closing the vault (`teamrefresh-01`).
2. With the phone's app in the background, an entry the desktop renames shows when the app comes back
   (`teamrefresh-02`).
3. A note the phone then saves reaches the server and the desktop, and neither the phone's save nor the
   rows coming back undo the desktop's rename.

The 2026-12-09 run passed 6 of 6 desktop checks; the UI test took 77.9 s.
