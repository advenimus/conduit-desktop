# iPad hands-on run tooling: the host for the checks that need the owner's hand

Not shipped. The host side of `ConduitiOSUITests/HandsOnLiveUITests.swift` in the iOS repo, for TESTING.md
section 3: 090 (camera scan), 094a (approval key on hardware) and 086 (before first unlock).

| File | What it is |
|---|---|
| `run.sh <step> [<udid>]` | One command per step: `up`, `scan`, `approve`, `approve-new-finger`, `bfu`, `lookups`, `down` |
| `bring-up.sh <dir>` | Relay on port 8197 (`HANDS_ON_RELAY_PORT` to change it) behind the local stack's proxy, then `host-driver.mjs` |
| `host-driver.mjs <dir>` | A real host with an outside program connected; shows its pair dialog on this Mac's screen and acts on `want-<name>` files |
| `signals.sh` | Turns the test's `conduit-signal <name>` log lines into files, and `need-<what>` into the owner's line |
| `tear-down.sh <dir>` | Stops what `bring-up.sh` started |

Order: `up`, `scan`, `approve`, then the owner adds a fingerprint, `approve-new-finger`, the owner removes it,
`bfu`, `lookups`, `down`. The run folder is `$TMPDIR/ipad-hands-on`; the driver's log (`driver.log`) says
how each question at the host ended, and `relay.log` counts the lookups.

Needs the iPad unlocked, on the Mac's network or cabled, with Auto-Lock set to Never, and the local stack up.
`bfu` also needs Conduit Dev's Show Previews set to Always on the iPad, set back afterwards.
