# Team link run tooling: a desktop host for the iOS team vault checks

Not shipped. The host side of `ConduitiOSUITests/TeamCredentialLinkLiveUITests.swift` in the iOS repo
(branch `build/ios-cred-link`).

| File | What it is |
|---|---|
| `teamlink-check.sh <udid> <derived data> <out dir>` | One run: takes the shared live lock, starts the driver, runs the UI test on the simulator, prints the results |
| `teamlink-driver.mjs <dir>` | The desktop side and its checks (see its header) |
| `teamlink-0*.png` | The phone's screens from the passing run on 2026-12-09 |

Build the iOS app for testing first (`xcodebuild build-for-testing -scheme ConduitiOS -derivedDataPath <derived data>`)
and have the local Appwrite up. The script removes the app and resets the simulator's keychain, so no
account is signed in.

## What it proves

1. A team entry's linked credential made on the desktop shows on the phone's dashboard, with the
   credential's username and password (`teamlink-01`).
2. Phone edits of two linked entries keep `credential_id` on the server and on the desktop, including
   an entry the desktop linked after the phone opened the vault (`teamlink-02`).
3. A team folder deleted on the phone leaves the folder soft-deleted, its entry with `folder_id` null
   and its subfolder with `parent_id` null on the server, and the desktop shows both at the root
   (`teamlink-03`).

The 2026-12-09 run passed 11 of 11 desktop checks; the UI test took 94.9 s. The desktop had the phone's
team edits within about 1 s (Realtime, same account).

The phone cannot make or change a link: the iOS entry editor has no credential picker (personal or
team vaults). That is a feature gap, not covered here.
