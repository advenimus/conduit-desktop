# Tests still to run

Private plan. One list of every test or hands-on check in the build plan that is not done yet, and the cheapest place that truly proves it. Updated 2026-12-09.

## Testing approach (owner, 2026-12-09)

Test by risk, not by checklist. The build is done; what is left is the final check and the owner's release steps.

- A real device is used only for a security fact that nothing else can prove. One run each: if it fails because of the test setup rather than the app, record the evidence and move on. No reruns to polish a harness.
- Everything else rests on what already passed: unit tests, mutation scores, the live suites and the simulator UI suites.
- Dropped on 2026-12-09 as not worth the device time: 086 before first unlock, D17 removal proof on a device, and the 094a steps after a new fingerprint (the access control is read in code and covered by unit tests). Each is noted below as "not run on hardware".
- Agents: the orchestrator plans, judges and merges; Sonnet agents build and run; Haiku agents look things up.
- Next after the last iPad run: the release steps in section 6, then a short check on the owner's iPhone.

How to read it:

- Source paths are relative to this folder (`build/`). "iOS repo" means `/Users/chris/orca/workspaces/conduit-iOS-private/headless-remote`.
- Status starts as "open". Move a row to "Done since" when it passes, with the date and where it ran.
- A real device is only listed where a simulator cannot prove the fact.

## 1. Mac alone (unit, live suite, packaged build on this Mac)

| ID | What it checks | Why here | Source | Status |
|---|---|---|---|---|
| 071 + 059 VNC on macOS | Real login, picture, typing and clipboard against this Mac's Screen Sharing, from Electron. 071 is merged (2026-12-09); this is its check before the beta | Runs on this Mac; needs Screen Sharing on and a user password the owner supplies | `findings/059-vnc-in-the-main-process.md` lines 149-161; `issues/071-vnc-view-as-a-frame-viewer.md` | open |
| 076 + 061 lock and sleep | The packaged app keeps working after screen lock and sleep; no Keychain prompt (061 step 6) | Runs here from the soak script; the owner must be at the Mac to unlock it | `findings/076-soaks.md` lines 123-139; `findings/061-keychain-gap-and-team-vaults.md` line 136 | open |
| 116 older desktop, team vault | The latest shipped desktop (0.18.3) opens a team vault whose memories a new desktop saved: (1) on the new desktop, in a team vault on a throwaway team, have an agent save a team memory; (2) open the same vault in the 0.18.3 app, signed in as the same account; (3) the sidebar, folder lists, counts, search and Home show no "Memory" entry; (4) edit and sync another entry in 0.18.3 and see it on the new desktop; (5) on the new desktop the memory text is unchanged | Needs a Team account signed in on the shipped app; the isolated run used local mode only | `findings/116-phone-and-older-apps.md` (Not covered) | open |
| 116 older desktop, Cloud Sync | A memory the new desktop changes keeps its text through the shipped desktop with Cloud Sync: (1) a Pro account with Cloud Sync on, the vault open on the new desktop with a memory; (2) open it on 0.18.3 on the same account; (3) change the memory on the new desktop and wait for sync; (4) edit another entry on 0.18.3 and let it sync; (5) the new desktop still has the new memory text and the edit, with no conflict | The isolated run used the shared file, not the server | `findings/116-phone-and-older-apps.md` (Not covered) | open |
| 031 sleep with a question open | A Claude approval left waiting while the Mac sleeps is still answerable (a frozen-process stand-in passed 2026-12-09; it does not cover the app freezing, network drops or sign-in expiry) | Real Claude plus a real Mac sleep, with the owner at the Mac | `findings/031-claude-provider-checks.md` line 215 | open |
| 072 tray alerts and login | Tray alerts look right as macOS draws them; Start at login works on a signed build | Packaged signed copy runs here; login test needs a log out and in | `OVERNIGHT-2026-12-03.md` (checklist item 4) | open |

## 2. iPhone or iPad simulator

| ID | What it checks | Why here | Source | Status |
|---|---|---|---|---|

## 3. Real iPad (the owner's iPad Air 11-inch M3, paired over Wi-Fi)

| ID | What it checks | Why here | Source | Status |
|---|---|---|---|---|
| 097 D17 on a device | The service extension removes an answered question's notification on a real device (`simctl` pushes never run the extension). The extension now logs `<kind> push: N delivered, removed M stale` (subsystem `com.conduitapp.ios.notifications`) | `devicectl device sysdiagnose` failed on the iPad on 2026-12-09, locked or not; read the log live with Console.app on the Mac instead | `findings/097-run/README.md` | not run on hardware (dropped 2026-12-09) |
| 086 before first unlock | After a restart, with the device never unlocked, a push shows only its fixed text and fetches nothing | Keychain class `afterFirstUnlock` cannot be tested on a simulator. The owner skipped it on the phone | `findings/086-push-on-ios.md` lines 121-125 | not run on hardware (dropped 2026-12-09) |
| 094a approval key on hardware | The Secure Enclave key is made at pairing, signs only after Touch ID or passcode, and after a new fingerprint is added Touch ID no longer signs (the passcode still does, per the 094a access control) | The simulator refuses this access control (error -1020). iPad uses Touch ID instead of Face ID, so only the Face ID prompt itself waits for an iPhone | `issues/094a-always-ask-answers-are-signed-by-a-face-id-key.md` line 10; iOS repo `docs/MUTATION_TESTING.md` line 93 | not run on hardware: the one 2026-12-09 try stopped at a test-setup race: the camera read the code about 2 s after the scan screen opened, before the test looked for it. An earlier try stalled after Codes match with the iPad turning mid-tap; a real-relay test proved pairing survives a code lapsing (`relay/src/__tests__/pairing-rotation.test.ts`). The same key is checked with Face ID in the iPhone check (section 4) |

## 4. Real iPhone only

| ID | What it checks | Why here | Source | Status |
|---|---|---|---|---|
| 093 + 094a Face ID | Chats opens with Face ID, an always-ask answer asks Face ID, and the host accepts the signed answer (one run; enrolment-change steps dropped by the testing approach) | Only an iPhone has Face ID hardware; the simulator fakes the match and the iPad has Touch ID (assumed from the model, not read in a source) | iOS repo `docs/MUTATION_TESTING.md` line 93 ("need a check on a real iPhone") | open |
| 084 + 085 real network | Pairing and the relay link work on cellular and survive a switch from Wi-Fi to cellular, through the real proxy | Needs a cellular radio (the iPad Air may be Wi-Fi only, assumed) and a relay the owner has deployed | `findings/084-lean-relay-check.md` line 157; `findings/085-handshake-library.md` line 163 | open |
| 116 App Store iOS with memories | The released iOS app on a phone whose personal vault holds memories (saved on the desktop): none shows in the tree, counts, search or Home, and a desktop memory change still reaches the desktop intact after the phone edits another entry | The simulator run used the integration branch, which has the same hide, list and crypto code as released 1.2.1; the App Store build itself was not run | `findings/116-phone-and-older-apps.md` (Not covered) | open |

## 5. Windows VM / Linux VM

Where the app runs on the VM, it is the beta build. W and L numbers are the checklist numbers in the findings. Items W8 to W11 in `findings/057-058` are replaced by the agent link list below, because the agent link hardening (merged 2026-12-08) fixed the two weaknesses they probe.

| ID | What it checks | Why here | Source | Status |
|---|---|---|---|---|
| 057-058 W1-W2 | Windows: the tray icon, tooltip, menu and click-to-open work with the window closed | Windows | `findings/057-058-windows-linux-from-docs.md` lines 77-78 | open |
| 057-058 W3-W5 | Windows: a hidden web session keeps running with the window closed, after Win+L for 2 minutes, and with a WebView2 entry | Windows only; the docs do not settle it | `findings/057-058-windows-linux-from-docs.md` lines 79-81 | open |
| 057-058 W6-W7 | Windows: Start at login works, and a "needs your OK" toast with Once, Deny and Open chat shows | Windows (needs the installer's Start menu shortcut) | `findings/057-058-windows-linux-from-docs.md` lines 82-83 | open |
| 060 agent link A1-A8 | Windows: random pipe name per start, link file private to the user, other account refused, old configs still work, WebView2 pipe private | Needs two standard Windows accounts | `findings/060-windows-hello-from-docs.md` lines 53-69 | open |
| 060 terminal pipes T1-T6 | Windows: the patched node-pty builds, terminals work, other account cannot read or connect | Windows build plus two accounts. The patch is uncompiled on Windows | `findings/060-windows-hello-from-docs.md` lines 77-83 | open |
| 074 Hello H1-H4 | Windows: Quick Unlock offer, setting text, Windows Security prompt, cancel keeps the vault locked | Real Windows Hello prompt | `findings/060-windows-hello-from-docs.md` lines 39-42; `issues/074-windows-hello-start-unlock.md` | open |
| 074 Hello H5-H8 | Windows: start unlock lists the trusted vaults, one prompt opens them all, prompt shows in front, too many tries falls back | Real Windows Hello prompt | `findings/060-windows-hello-from-docs.md` lines 43-46 | open |
| 074 Hello H9-H13 | Windows: no PIN falls back to passwords (also on Windows 10), Defender does not block, log lines on failure | Windows 10 and 11 VMs | `findings/060-windows-hello-from-docs.md` lines 47-51 | open |
| 102 Windows | Windows: setup dialog shows the helper path, chats use a Conduit tool, `ping -t` ends when its tab closes, Defender or SmartScreen does not block `conduit-mcp.exe` | Windows; the helper is built but not run there | `issues/102-agent-helper-as-its-own-signed-program.md` lines 41-44 | open |
| 059 + 071 Windows VNC | Windows: login, picture, typing and clipboard against TightVNC, UltraVNC or RealVNC. 071 is merged (2026-12-09); this is its check before the beta | Needs a Windows VNC server | `findings/059-vnc-in-the-main-process.md` line 160 | open |
| 076 RDP soak | Windows: 30-minute and 2-hour soak with an RDP session | Needs a Windows RDP host, and the FreeRDP helper built on the Mac | `findings/076-soaks.md` line 29 | open |
| 057-058 L1-L3 | Linux: the tray host check on Ubuntu, Fedora and KDE; tray menu where a host exists; minimise instead of hide where none | Three Linux desktops, Wayland and X11 | `findings/057-058-windows-linux-from-docs.md` lines 91-93 | open |
| 057-058 L4-L5 | Linux: a hidden web session keeps running with the window closed or minimised, on Wayland and X11 | Never-shown windows under Wayland are not covered by any doc | `findings/057-058-windows-linux-from-docs.md` lines 94-95 | open |
| 057-058 L6-L7 | Linux: autostart file points at the AppImage, and a notification click opens the chat | Linux | `findings/057-058-windows-linux-from-docs.md` lines 96-97 | open |
| 104 + L8 no keyring | Linux: with no key store, the "No system keyring found" note shows once and nothing is saved | Needs a desktop with no keyring | `issues/104-linux-with-no-key-store-stores-nothing-unencrypted.md`; `findings/057-058-windows-linux-from-docs.md` line 98 | open |
| 075 L9 live suites | Linux: `node scripts/verify/run.mjs trust chats external-agents` passes | The harness has only run on macOS | `issues/075-windows-and-linux-running-without-a-window.md` line 19; `findings/057-058-windows-linux-from-docs.md` line 99 | open |
| 102 Linux | Linux: a Claude chat uses a Conduit tool and the helper prints its version, AppImage and deb | Linux | `issues/102-agent-helper-as-its-own-signed-program.md` lines 46-48 | open |
| 059 Linux clipboard | Linux: VNC clipboard works both ways on a real desktop (optional) | The container runs missed it; may be the container's setup | `findings/059-vnc-in-the-main-process.md` lines 87 and 161 | open |

## 6. Owner only (a decision, an approval, a sign-in, production or App Store)

| ID | What it checks | Why here | Source | Status |
|---|---|---|---|---|
| 097 production setup | Deploy the push table, function and keys; set the relay key; make the Apple App IDs, profiles and push capability for a Release build | Production server and Apple developer account | `issues/097-push-with-press-and-hold.md` lines 29-35 | open |
| 101 TestFlight device check | Release build from TestFlight does the end-to-end phone story, push through production APNs included. Run it on the iPad or iPhone once the build exists | The owner uploads to App Store Connect; needs the 097 production setup first | `issues/101-phone-phase-final-integration-check.md` (type: iOS device, TestFlight) | open |
| 101 relay load | The relay holds the stated load on a production-sized server, with TLS, and the executor's PHP memory limit is checked | Production server (8 cores, shared). Run against a staging project, never the production one. The load script aims at a running relay with `--relay-url` and `--fake-listen` (docs/RELAY.md "Load script"); the image now runs compiled JavaScript and 256 MB holds 1,000 streams at about 100 MiB (`findings/relay-load-2026-12-09.md`) | `issues/101-phone-phase-final-integration-check.md`; `findings/084-lean-relay-check.md` lines 154-162 | open |
| 098 App Store wording | The Free plan sheet wording passes the owner's App Store rules check | Owner's judgement and App Store rules | `issues/098-paid-gate-for-pairing-and-the-free-plan-sheet.md` line 18 | open |
| 064 real Touch ID | The real Touch ID prompt at app start opens the trusted vaults (tests use a stand-in) | Needs the owner's finger | `issues/064-start-unlock-macos.md` line 30; `OVERNIGHT-2026-12-03.md` (checklist item 3) | open |
| 032 + 082 real Codex | After `codex login`: a real model calls Conduit's tools, parallel turns against plan limits, a tool over 30 seconds, hooks switch, a real reply recording, and the 082 real-provider chats | Signed in 2026-12-08 on a free plan with small limits, so only one short real chat at a time; parallel turns and plan-limit checks wait for a paid plan | `findings/032-codex-provider-checks.md` lines 21 and 179-185 | sign-in done; runs limited |
| 102 macOS notarized build | `spctl` says Notarized Developer ID on the helper, fuse check, old agent entries rewritten, a Claude and a Codex chat use a tool | Needs the CI-signed and notarized build | `issues/102-agent-helper-as-its-own-signed-program.md` lines 33-39 | open |
| Production server checks | After deploying the team Agent trust schema and `scheduled_runs_allowed`: Pro and Team can run scheduled chats, Free cannot, admins can switch Agent trust | Production deploy | `OVERNIGHT-2026-12-03.md` ("Before any release") | open |
| Production index check | After each Appwrite upgrade, the `_cw_transaction_id_order` index still exists on `transactionLogs` | Production server | `findings/prod-database-load-2026-12-07.md` line 30 | open |
| 085 outside review | The outside model review of the handshake and pairing code before the phone ships | Owner decision of 2026-12-03 (Mythos, once available) | `findings/085-handshake-library.md` line 162; README "Phone encryption (085)" | open |
| Go-ahead to publish | Say the whole rework is ready before anything is pushed to the public repo | Owner decision | `issues/082-desktop-final-integration-check.md`; `issues/101-phone-phase-final-integration-check.md` | open |

## Notes

- Gaps noted: iOS has no credential picker (a new feature, left for later). Fixed 2026-12-09: iOS team vaults now refresh while open; Switch Vault and Lock Vault lead the vault menu on every iPhone; iOS folder delete (team and personal) matches the desktop. Still open: team entries left under folders deleted before 2026-12-09 stay live on the server (needs an owner-approved cleanup).

- Known gaps of the effort picker (2026-12-10): an agent cannot set a scheduled chat's effort through the scheduled-chat tools (it keeps the one the user set in the app when it changes other parts), and the phone's scheduled list does not show the effort. The effort of a Codex chat changed mid-chat (sent as `effort` on `turn/start`) was run only on the provider stand-in, never on the real Codex.
- 061 steps 1 to 5 are not listed. Ticket 102 answered them on a Developer ID build (the helper cannot read the app's Keychain item), so only step 6 stays, and it sits with 076 above.
- 028 ran on 2026-12-09 (see Done since). 083, 001 and 090 are built.
- 071 is merged (2026-12-09): the VNC tab draws frames from the main process and the window never holds the VNC password. The two VNC rows (macOS in section 1, Windows in section 5) are its check before the beta.

## Done since

- 2026-12-12, this Mac and iPhone simulator: 116 phone and older apps. Memory contract and vectors; the shipped 0.18.3 desktop and the phone show no memory and keep a memory the new desktop changed; a phone-started chat loads memories. Team vault and Cloud Sync with the older desktop stay open above. `findings/116-phone-and-older-apps.md`
- 2026-12-08, this Mac: 082 full verify. 164 passed; the one failure was a harness helper, fixed, then 4 of 4 passes. One trust scenario still pending (needs a web entry opened by the user). `findings/082-final-check.md`
- 2026-12-08, this Mac: 082 full mutation. 96.01 percent; every security part 80 percent or more. `docs/MUTATION_TESTING.md`
- 2026-12-08, this Mac: 082 real Claude. Reply, tool call with Once, and restart then continue all pass on Claude Code 2.1.340. `findings/082-run/`
- 2026-12-08, this Mac: 082 real Codex reply (one run, free plan). Pass on Codex 0.174.0; it found the missing version note, now fixed. Tool-call and saved-chat runs held for plan limits.
- 2026-12-09, this Mac: 101 pairing suite. 27 of 27 pass in 220 s.
- 2026-12-09, this Mac: 101 iOS full mutation. Package 99.23 percent, app 100 percent; the one survivor noted harmless in the iOS `docs/MUTATION_TESTING.md`. Desktop covered by the 082 full run.
- 2026-12-09, iPhone and iPad simulators: 101 live UI suites Pairing, Chats, Approval, HostStates, Rewind and scheduled, Columns all pass on both, with three app fixes (approval card names the password; iPad keyboard no longer flips Chats to two columns; a tap anywhere on an approval mode row picks it). Drivers in `findings/101-run/`.
- 2026-12-09, iPhone simulator + live harness: 028 several vaults. Released iOS 1.2.1 and the integration branch both pass Pro 11/11, Free 14/14, Team 13/13; no iOS fix needed. It found a desktop team-sync delay for edits from the same account's other devices (fix in progress) and a take-over sheet whose buttons sit below the fold on iPhone (fix in progress). `findings/028-ios-with-several-vaults.md`
- 2026-12-09, iPhone and iPad simulators: 101 push suite, both tests with the lock test on, 2 of 2 runs each. Cause of the earlier failure: a push that lands while a notification's look is open goes into that look and never into the list; the simulator driver now waits for the test before each push.
- 2026-12-09, this Mac + live harness: team vault sync. Edits from the same account's other devices now arrive in about 2.5 s; offline edits survive a quit; folder deletes, linked credentials and deletes from other devices sync; resilience suite 7 of 7.
- 2026-12-09, iPhone simulator + live harness: iOS team vaults keep linked credentials, TOTP secrets, icons and colors; a team folder deleted on the phone empties to the root on the desktop. `findings/teamlink-run/` 11 of 11.
- 2026-12-09, iPhone SE and iPad simulators: take-over and other vault sheets keep their buttons on screen at large text; several-vaults team run passes on iPhone SE.
- 2026-12-09, this Mac, real Claude Code: 031 crash then continue 3 of 3; versions behave as D4 says; the Claude floor is now the stable channel 2.1.332 after real runs on it. Fixed: a model picked mid-chat is kept on Continue; a refused first message leaves a new chat, not "Ready", and offers no terminal chat. `findings/031-extras-2026-12-09.md`
- 2026-12-09, this Mac: relay load script kept (`relay/scripts/load.ts`). 10 minutes at 1,000 pairs: 0 lost, p99 1.8 ms, 168 MiB. 2 hours at 500 pairs with reconnects and refreshes: 39.6M frames, 0 lost, no heap growth. Fixed: health read an idle loop as 20 ms of lag. `findings/relay-load-2026-12-09.md`.
- 2026-12-09, real iPad Air (Wi-Fi): 097 phone check passes, main test and lock-screen test, with Show Previews set to Always for the run (with When Unlocked the locked screen hides the text by design, D24 d). Fixed on the way: the test host's window reloaded when the checkout changed mid-run; the Notification Centre swipe opened Spotlight on iPad; the phone path now runs on step signals through the xcodebuild log, not timers; a dark lock screen is woken with the lock button.
- 2026-12-09, real iPad Air: 090 camera scan. The back camera read the host's QR code off the Mac screen and paired (17:03 run). Fixed on the way: Face ID wording on a Touch ID device (iOS and host refusal text, desktop docs).
- 2026-12-09, owner: 100 iPad screenshots approved (`findings/100-ipad-screenshots/`). Release path: a beta first, then 0.19.0. UI calls: the build makes its best guess now; the owner does one UI pass at the end.
- 2026-12-09, this Mac: pre-beta gate on 704cf205. Type check, lint (0 errors), root vitest 9,367 pass, mcp 372, server 141, full build, live pairing 30 of 30 and chats 15 of 15. iOS tip 6568fef: 1,381 unit tests pass, project file matches project.yml.
- 2026-12-10, this Mac: UI and UX review of the desktop app (chats, vaults and sessions, shell and Settings; 74 findings in `findings/ux-review/`), fixed on three branches, then the full live verify on ff813a10: 170 of 170 (one harness race fixed on the way, commit 1f7e1eee). iOS approvals now say Allow once, as on the desktop.
