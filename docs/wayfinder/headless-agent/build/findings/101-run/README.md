# 101 run tooling: the iOS live UI suites on a simulator

Not shipped. The desktop hosts the iOS repo's live UI tests (`ConduitiOSUITests/*LiveUITests.swift`) need,
run with this checkout's live harness against the local Appwrite, and one script that runs a suite end to end.

| File | What it is |
|---|---|
| `run-suite.sh <suite> <simulator udid>` | Builds the UI tests once, resets the app and the simulator's keychain, starts the suite's driver, runs the test class with its handoff, stops the driver. Prints `RESULT <suite> on <device>: ... in <s>s` |
| `host-driver.mjs <story> <dir> <udid>` | The shared host side: relay on a free loopback port, test users, host(s), the handoff file, the pairing confirm (only when the host's code is the phone's), Face ID on the simulator, and the step files each story acts on |
| `stories.mjs` | One story per test class: `pairing`, `approval`, `chats`, `rewind`, `states`, `columns`, `chatlist` |

`push` reuses `../097-run/bring-up.sh` and `tear-down.sh` (relay on port 8097 behind the local stack's proxy, so the notification extensions reach it), with the lock-screen test opted in.

Environment for `run-suite.sh`: `CONDUIT_IOS_DIR` (the iOS checkout to build), `RUN_DIR` (work folder, default `$TMPDIR/101-live`), `REBUILD=1`, `LIVE_LOCK` (a folder held with `mkdir` while the suite runs, for a shared local stack). Every host runs the provider stand-ins, so no real Claude Code or Codex starts.

| Suite | Test class | Hosts | What the driver does after pairing |
|---|---|---|---|
| pairing | `PairingLiveUITests` | 1 | nothing more |
| approval | `ApprovalLiveUITests` | 1 | an outside program asks to reveal a saved password (always asks) |
| chats | `ChatsLiveUITests` | 1 | a Codex chat ran before; the phone sends and starts a Claude chat |
| rewind | `ChatsRewindScheduledLiveUITests` | 1 | a Codex chat and a scheduled chat set up before; checks the host at `phone-done` |
| states | `HostStatesLiveUITests` | 2, plus a Free user | `paired`: both hosts ask; `answered`: host A restarts with its trusted vault locked; `saw-unlock`: unlocks it; `saw-unlocked`: turns it off; `saw-offline`: host B removes the phone's pairing with A |
| chatlist | `ChatListLiveUITests` | 1 | a Codex chat ran and a scheduled chat is set up before; nothing more |
| columns | `ChatsColumnsLiveUITests` | 2 | `paired`: a Claude chat in Ask asks on host A, then `asked`; `removed`: checks the server ended host B's pairing, then `done` |
| push | `PushLiveUITests` | 1 | see `../097-run/host-driver.mjs` |
