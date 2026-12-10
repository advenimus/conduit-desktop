# 028 findings: the iOS app beside a desktop with several vaults open

Check for ticket [028](../issues/028-check-the-ios-app-against-an-account-whose-desktop-has-sever.md). Gates [082](../issues/082-desktop-final-integration-check.md).

**Short answer.** The released iOS app (1.2.1, `origin/main` 010bdc0) works with a desktop that holds several personal vaults and a team vault open. Leases, the Free rule, the device cap and personal vault sync all behave, and the iOS integration branch behaves the same. Nothing in the iOS app needs a fix before the desktop release. One older desktop team-sync gap showed up in the runs (a phone's team vault edit reached the desktop only at its 5-minute reconcile); it was not new, not iOS, and not caused by several vaults. It was fixed on 2026-12-09 in desktop commit `e22cbc9c` (team sync applies every Realtime row by one rule, whoever wrote it); the same edit now shows on the desktop in about 1 second.

## How this was checked

- **Phone:** a new iPhone 17 Pro simulator on iOS 27.2, signed builds, driven by a new XCUITest, `SeveralVaultsLiveUITests` (iOS branch `build/028-ios-several-vaults`, commit db853ba). The same test file was built into a detached copy of `origin/main` for the released runs. It uses only what the released test support has.
- **Desktop:** the live harness of the integration checkout (`advenimus/headless-remote` at 368a28e9) on the local Appwrite, run by [028-run/host-driver.mjs](028-run/host-driver.mjs). One desktop, one test user per run, vaults made in a folder of the simulator's On My iPhone, so the desktop and the phone open the same file (the phone through the system file picker). The driver takes turns with the phone through files and records each check in `checks.json`. One run: [028-run/phone-check.sh](028-run/phone-check.sh) `<udid> <derived data> <free|pro|team> <out dir>`.
- **Setup per run:** the desktop opens Alpha, then Bravo (two personal vaults), plus a team vault on the Team plan; an outside agent starts one local shell (a session of no vault). On Pro and Team the driver fills the 5-device cap with four fake devices before the phone opens anything.
- **Tags.** Verified (run) means a live run showed it. Verified (code) means the code was read end to end. Assumed means neither.

### Final runs (all passed)

| Phone build | Plan | Phone test | Desktop checks |
|---|---|---|---|
| released 1.2.1 | Pro | passed (106 s) | 11 of 11 |
| released 1.2.1 | Free | passed (150 s) | 14 of 14 |
| released 1.2.1 | Team | passed (131 s) | 13 of 13; the phone's team edit showed on the desktop 169 s after the server had it |
| integration branch | Pro | passed (107 s) | 11 of 11 |
| integration branch | Free | passed (152 s) | 14 of 14 |
| integration branch | Team | passed (133 s) | 13 of 13; team edit on the desktop 167 s after the server |

Before the driver waited for the team reconcile, two Team runs passed every phone and lease step and failed only because the desktop did not list the phone's team entry within 90 s (see Odd things 1). Earlier failed runs were test-side: picker navigation, sheet buttons below a half-height sheet, and three crashes of the simulator's test runner (not the app).

## Q1. Do sync, leases and device slots on the phone behave when the desktop holds several personal and team vaults?

**Answer.** Yes.

- **Leases.** The phone opening Alpha on Pro took one lease, on Alpha only; the desktop kept live leases on both Alpha and Bravo, before and after a heartbeat. Verified (run, Pro and Team, both builds).
- **Device slots.** With four fake devices plus the desktop, the phone got "Too many devices" and took no lease. The sheet lists the desktop once: "Mac Studio: 2 vaults open, active 1 minute ago" ([screenshot](028-run/vaults-01-device-cap.png)). After the fakes were released, two devices were counted (the desktop once, the phone once). Verified (run).
- **Personal vault sync.** The phone's edit to Alpha reached the desktop's Alpha within a few seconds and stayed out of Bravo. The desktop's later edit to Alpha showed in the phone's sidebar. Verified (run, Pro and Team, both builds).
- **Busy count per vault.** The desktop reports its shell on the vault it opened first, and 0 on the other. The phone's take-over sheet for Alpha said "Mac Studio has 1 open connection and an AI task running" (counted once, not per vault). After the desktop took Alpha back, Bravo became the vault open longest and carried the shell; the phone's sheet for Bravo then showed it, still once. Verified (run). This is 016's design; the wording on the phone is right.
- **Realtime.** The phone subscribes only to its own device's rows and ignores rows of other vaults (`SessionRealtime.swift`), so the desktop's many lease rows never reach it. Verified (code).
- **Team vault.** On Team the phone opened the desktop's team vault (recovery passphrase on a new device), listed the desktop's team entry, and its own edit reached the server in under 30 s. At the time of these runs the desktop showed that edit only 167 to 169 s after it reached the server, at its periodic reconcile. Verified (run). This was fixed afterwards in `e22cbc9c`; see "Odd things".

## Q2. On Free, does the phone taking one vault leave the desktop's other vaults open?

**Answer.** Yes.

- The phone opening Alpha got "Open on Another Device" naming the desktop ([screenshot](028-run/vaults-11-free-takeover-alpha.png)). Use Here Instead opened it. Verified (run, both builds).
- Server rows right after: desktop Alpha `displaced (takeover)`, desktop Bravo `active`, phone Alpha `active`. Bravo kept its lease through a heartbeat, and stayed open on the desktop with no lock reason. Verified (run).
- The desktop, with Alpha in front, showed "Opened on 028 Several Vaults" (the simulator's name). Verified (run).
- The phone's edit to Alpha was published to the shared file. The desktop took Alpha back from its notice; the phone then showed "This vault is now open on Mac Studio. Your changes from this device were saved." ([screenshot](028-run/vaults-13-displaced-by-desk.png)), and the phone's edit was in the desktop's Alpha. Both desktop vaults were open again. Verified (run).
- **What the phone shows when a vault is held by the desktop:** opening Bravo, still held by the desktop, gave the same take-over sheet naming the desktop ([screenshot](028-run/vaults-14-free-bravo-held.png)). Cancel took nothing: the desktop kept both leases. Verified (run).

## Q3. Does anything in the iOS app need a fix before the desktop release?

**Answer.** No. The released app and the integration branch behave the same in every step, and the session code they share is the same (`git diff origin/main advenimus/headless-remote` touches no file under `ConduitSession`, `ConduitSync`, `Core/Vault`, `Core/Sync` or `Features/Vault` except 3 lines in `VaultSourceView.swift`). Two iOS layout points below are older and minor.

## Odd things found (none caused by several vaults)

1. **Desktop: a team vault edit from the same account's other device arrived only at the 5-minute reconcile. Fixed on 2026-12-09 in `e22cbc9c`.** Team sync now applies every Realtime row by one rule, whoever wrote it. Evidence for the fix: the 51 team-sync tests pass, putting the old skip line back makes 4 of them fail, and the live team link run of 2026-12-09 shows the edit on the desktop in about 1 s. What follows describes the problem as found, with the line numbers of that time. Root cause: the desktop's team sync drops every Realtime row whose `updated_by` is the signed-in user (`electron/services/vault/team-sync.ts:570`, and the same for folders at 680 and password history at 739), meant to skip its own echoes. A phone or second computer of the same account writes rows with that same user id, so they are dropped too, and only the full reconcile (`RECONCILE_INTERVAL_MS`, 5 minutes, line 24) brings them in. Evidence: live, the phone's team entry was on the server and the desktop listed it 167 to 169 s later (both builds); the code is unchanged since the first public commit, so released desktops behave the same. It was not fixed in this check; it was fixed afterwards as noted above.
2. **iOS: team vaults have no live updates.** `TeamVaultManager.refresh` is pull-to-refresh only, so the desktop's team edits show on the phone after a pull. Verified (code). Older behaviour, not checked live.
3. **iOS: the take-over sheet's buttons can sit below a half-height sheet on iPhone.** When the "may be a different copy" note shows, Use Here Instead and Cancel are out of sight until the sheet is dragged up ([screenshot](028-run/vaults-11-free-takeover-alpha.png)). The test drags the sheet up first. Older layout, minor.
4. **Desktop: any path under `/Volumes/` is called "a network share".** The test folder lives on an external disk here, so the phone said the desktop "has this vault open from a network share. That may be a different copy" for the very same file (`electron/services/vault/network-lock.ts:73`). A real vault on a USB disk would get the same wording. Older, not iOS.
5. **"active 1 minute ago" for a desktop in use.** The harness window is not focused, so the desktop's activity time goes stale (the focus signal noted in 012). Not iOS.

## Reuse

Rerun any case with `phone-check.sh` (it takes the shared live lock for the run only, removes the app and resets the simulator's keychain first). The test skips without `TEST_RUNNER_CONDUIT_VAULTS_HANDOFF`.
