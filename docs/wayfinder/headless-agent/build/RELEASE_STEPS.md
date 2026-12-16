# Release steps (owner)

Private plan. Do not push, publish or open issues from this folder.

The build is done. This is the list of what only you can do, in the order that works. Go top to bottom. Where two steps say they can run together, you can do them on the same day in any order.

Written 2026-12-09 from [TESTING.md](TESTING.md) (section 6 and the owner rows in sections 1, 4 and 5), [README.md](README.md) (D1 to D24), the findings files named in each step, [docs/RELAY.md](../../../RELAY.md), [docs/APPWRITE.md](../../../APPWRITE.md), [docs/releases/](../../../releases/README.md) and the iOS repo.

## How to read it

- Every step has: what to do, how you know it worked, and where the detail lives.
- "Needs" names the steps that must be done first. "Runs with" names steps you can do at the same time.
- Secrets are named, never written here. Each one says where it lives. Real server addresses stay out of this file too: `<production endpoint>` means the production address in `docs/APPWRITE.md`, "Environments".
- `<iOS repo>` is `/Users/chris/orca/workspaces/conduit-iOS-private/headless-remote`. `<desktop repo>` is `/Users/chris/orca/workspaces/conduit-desktop/headless-remote`.

## At a glance

| Part | Steps | What it gets you |
|---|---|---|
| Already done | S1 to S4 | Security review of 2026-12-13: what is live, and where the backup is |
| Before you start | B1 to B4 | Four small jobs for the build team, so your steps do not hit a wall |
| 1. Start now | 1 to 4 | Slow things (outside review, Apple setup) and two approvals that only need your eyes |
| 2. Production backend | 5 to 8 | The server knows about phones, push and the new rules |
| 3. Relay | 9 to 11 | The phone has somewhere to connect |
| 4. Phone | 12 to 14 | TestFlight build, then the real-device checks |
| 5. At your Mac | 15 to 19 | The hands-on checks that need you at the keyboard |
| 6. Publish | 20 to 27 | Go-ahead, website, beta, VM checks, release, App Store |
| Later | 28 to 30 | Decisions and clean-up after the release |

The longest chain is 5, 7, 11, 13, 14, then 20 onward. Do 1 and 2 first because they wait on other people or on Apple.

## Already done: security review of 2026-12-13

Done on 2026-12-13 with your go-ahead. Listed so nobody repeats them or undoes them.

| # | What | State |
|---|---|---|
| S1 | Full backup of the production Appwrite database before any change | On the server: `/root/backups/appwrite-before-security-deploy-2026-12-13.archive.gz` (owner-only file). Keep it until step 27 |
| S2 | Production backend deployed from this branch (`deploy.ts`, no `--seed`, no new variables) | Live. New tables, columns and indexes added; nothing dropped. The push, lookup and relay variables are **not** set yet: step 7 sets them |
| S3 | The same deploy on the `conduit-staging` project | Live. Staging holds a copy of production data from the move to Appwrite. Decide in step 29 whether to keep it |
| S4 | Local `main` fast-forwarded to the `api` name-lookup rule (`ad48038c`) | Not pushed. Any deploy from `main` now keeps that rule. Step 20 merges the rest |

Deploy keys `deploy-2026-12-13` (production and staging) expire on their own on 2026-12-14. Make a new short-lived key for each later deploy.

## Before you start: four jobs for the build team

These are code or file changes, not owner work. Ask the lead to finish them before the step that needs them. I found each one while reading the sources.

| # | Job | Needed by | Why |
|---|---|---|---|
| B1 | Add `aps-environment` set to `production` to the iOS app's Release entitlements (`<iOS repo>/ConduitiOS/Resources/ConduitiOS.entitlements`) | Step 12 | Only the phone Debug file has it today, so a TestFlight build would get no push. Source: `issues/097-push-with-press-and-hold.md`, "Production setup" item 3 |
| B2 | Raise the iOS version to 1.3.0 and the build number above 115 in `<iOS repo>/project.yml`, then regenerate the project | Step 12 | The app says 1.2.1, but its What's New screen already holds 1.3.0 (`ConduitiOS/Features/WhatsNew/WhatsNewCatalog.swift`) |
| B3 | Raise the desktop version in `package.json` (now 0.18.4-beta.2) | Steps 21 and 25 | The release workflow stops if the tag and `package.json` differ. Source: `.github/workflows/release.yml`, "Check the tag matches package.json" |
| B4 | Add the desktop in-app What's New entry for 0.19.0 and its `demo.gif` under `release-notes/` | Step 25 | `release-notes/manifest.json` stops at 0.18.3. The app reads it from the public repo's main branch. You have asked before that this step is never skipped |

| B5 | iOS security changes of 2026-12-13 are merged into the iOS `advenimus/headless-remote` branch (relay passes, host and certificate trust for SSH and RDP, long approval actions, recovery codes). The memory seal change is on `build/116-memory-contract`, so it ships only if that branch does | Step 12 | Nothing to do unless step 12 builds from another branch. The RD Gateway branch gets the same certificate check before it merges |

Also: a beta notes file `docs/releases/v0.19.0-beta.1.md` for step 21 (format in `docs/releases/README.md`, "Betas"). The 0.19.0 notes already exist.

---

## Part 1. Start now

### 1. Send the phone encryption code for an outside review

- Needs: nothing. Runs with: everything. Start it first, because it has the longest wait.
- Do: give the reviewer the two encryption modules, the test vectors and the written design.
  - Desktop: `electron/services/pairing/` (`noise.ts`, `link-handshake.ts`, `link-frame.ts`, `pairing-protocol.ts`) and `electron/services/pairing/__vectors__/`.
  - iOS: `<iOS repo>/Packages/ConduitSync/Sources/ConduitPairing/`.
  - Design: `docs/PAIRING.md`, `docs/REMOTE_LINK.md` and `findings/085-handshake-library.md`.
- Your call: your 2026-12-03 decision names "Mythos, once available". If it is not available, decide whether the phone waits or ships without it. Nothing in the sources decides this for you.
- Works when: you have a written answer, and every real finding is fixed or you accepted it.
- Gates: step 26 (App Store submission). The desktop does not wait on it.
- Source: [README.md](README.md) "Phone encryption (085)"; [findings/085-handshake-library.md](findings/085-handshake-library.md) "Still open"; [TESTING.md](TESTING.md) section 6.

### 2. Set up Apple for push and the notification extensions

- Needs: nothing. Runs with: 1, 3, 4, and Part 2.
- Do, in the Apple developer account:
  1. Make App IDs and provisioning profiles for `com.conduitapp.ios.notification-service` and `com.conduitapp.ios.notification-content`. Every build embeds both extensions, so a Release archive fails without them.
  2. Switch on the Push Notifications capability for `com.conduitapp.ios`.
  3. Have the team's APNs key ready (the `.p8` file, its key id and the Apple team id). If you made it Sandbox only, make a new one that covers production. Apple's key options are not described in our docs.
  4. Optional: ask Apple for the `com.apple.developer.usernotifications.filtering` entitlement. Without it, an answered question's old notification is replaced quietly in place instead of vanishing. Pressing it still says "Already answered". The build team adds the entitlement and one Info.plist flag only if Apple grants it.
- Works when: the portal shows the capability and Xcode downloads the three profiles with no signing error.
- Source: `issues/097-push-with-press-and-hold.md`, "Production setup" item 3; [README.md](README.md) D17, D24.

### 3. Check the Free plan sheet wording (098)

- Needs: nothing. Runs with: 1, 2, 4.
- Do: read the sheet a Free user sees when they tap Chats on the phone. It says: "Chats on the phone are part of Pro and Team" and "Pairing this phone with a computer comes with the Pro and Team plans. Chats on the computer itself work on every plan." It has no link, no price and no button (D18). Decide if that passes the App Store rules.
- Works when: you say "wording is fine", or give the new words.
- Gates: step 26.
- Source: `issues/098-paid-gate-for-pairing-and-the-free-plan-sheet.md`; the text is in `<iOS repo>/ConduitiOS/Features/Chats/HostStateScreens.swift`.

### 4. Approve the iPad screenshots (100, D16)

- Needs: nothing. Runs with: 1, 2, 3.
- Do: ask the lead for the iPad two-column Chats screenshot and the Settings, Chats screenshot. Look at them. Say approve, or say what to change.
- Gap: the sources do not say where the screenshots are kept now. The lead has to produce them again from the iPad simulator.
- Works when: you have said "approved".
- Gates: step 12 (the iOS release build).
- Source: [README.md](README.md) D16 and the ticket 100 row; [TESTING.md](TESTING.md) section 6.

---

## Part 2. Production backend

Do these in order. Nothing here touches the public repo.

### 5. Gather the three secrets

- Needs: 2 (for the APNs key). Runs with: 3, 4.
- Do:
  1. Find these and keep them in your password manager, never in a repo or a chat: the Appwrite **API key** for deploys; the **APNs auth key** (`.p8` file) with its **key id**; the Apple **team id**.
  2. Make the **lookup signing key**, once. It signs the small passes the phone's notification extension uses:
     `node -e "console.log(require('crypto').generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"`
     Copy the output into your password manager, then clear the terminal.
  3. Make the **relay signing key** the same way (run the first command again, a second key). The `api` function signs 5-minute relay passes with it. Keep it next to the lookup key.
  4. Work out the public half of each key now, for step 11:
     `node -e "const c=require('crypto');console.log(c.createPublicKey(c.createPrivateKey({key:Buffer.from(process.argv[1],'base64'),format:'der',type:'pkcs8'})).export({format:'jwk'}).x)" <the key from above>`
- Works when: the API key, APNs key plus id, team id, both private keys and both public halves are in your password manager.
- Source: `issues/097-push-with-press-and-hold.md` "Production setup" items 1 and 2; [docs/APPWRITE.md](../../../APPWRITE.md) "Secrets".

### 6. Add the new plan keys to the production plan rows

- Needs: nothing. Runs with: 5. Do it before step 8.
- Do: in the production Appwrite console, open the `tiers` table and edit each row's `features` JSON so it has both keys:

  | Key | Free | Pro | Team |
  |---|---|---|---|
  | `scheduled_chats_enabled` | false | true | true |
  | `pairing_enabled` | false | true | true |

  Add only what is missing and change nothing else.
- Why by hand: `docs/APPWRITE.md` says never seed production, and the seed run is only for new and local stacks. Without these keys, scheduled chats and pairing are refused for everyone, Pro included.
- Works when: you read each of the three rows back and both keys are there.
- Source: [docs/APPWRITE.md](../../../APPWRITE.md) "Tier System" notes and "Deploy"; [OVERNIGHT-2026-12-03.md](OVERNIGHT-2026-12-03.md) "Before any release".

### 7. Deploy the production backend

- Needs: 5, 6, and a copy of the desktop repo at the final commit. Runs with: 9 and 10.
- This is the "production server redeploy". It brings: the phone pairing and push tables (`pairings`, `pairing_push`), the push and lookup-pass functions, the team Agent trust switch, the team "Agents can save team memories" switch (`teams.agent_memory_allowed`, `set_team_agent_memory` and its two audit actions, ticket 112), the scheduled chat plan check, the app icon count on pushes (`push_send` takes `p_badge`; until this deploy, pushes carry no count), and the new rule that refuses a team entry linked to a credential in another vault.
- Do: in one terminal, set the deploy values and the function variables, then run the deploy. Use no `--seed`.
  ```
  APPWRITE_ENDPOINT=<production endpoint>   APPWRITE_PROJECT_ID=<production project id>   APPWRITE_API_KEY=<API key>
  CONDUIT_LOOKUP_SIGNING_KEY=<lookup private key>   CONDUIT_APNS_KEY=<.p8 text or base64>
  CONDUIT_APNS_KEY_ID=<key id>   CONDUIT_APNS_TEAM_ID=<team id>
  CONDUIT_APNS_TOPIC=com.conduitapp.ios   CONDUIT_APNS_ENVIRONMENT=production
  CONDUIT_RELAY_SIGNING_KEY=<relay private key>
  node appwrite/scripts/deploy.ts
  ```
  A variable you leave out stays as the server has it. The other function variables (service secret, Resend keys) are already set; do not change them.
- The schema part was already deployed on 2026-12-13 (S2). Run it again anyway at the final commit: it only adds what is missing, ships the final function, and sets these variables. Take a fresh backup first, like S1.
- Ask the lead to confirm the commit first. `docs/APPWRITE.md` says production deploys need your explicit yes, and it never drops or renames anything.
- Works when: the script ends with no error; the console shows a new `api` function deployment; the `pairings` and `pairing_push` tables exist; the push variables show in the function settings (secret ones hidden); `teams` has the `agent_memory_allowed` column. Deploy this before the desktop release: the desktop reads that column with agent trust, and a server without it fails that read, so team agent trust and team memory saves stay off until it is there.
- Source: [docs/APPWRITE.md](../../../APPWRITE.md) "Deploy" and "Secrets"; `issues/097-push-with-press-and-hold.md` "Production setup" item 1.

### 8. Check the production server

- Needs: 7. Runs with: 9, 10, 11.
- Do, with test accounts on the production desktop (see step 13 for how to run it):
  1. A Pro account runs a scheduled chat. A Team account does too. A Free account is refused and the chat waits as "needs Pro or Team". (The server rule `scheduled_runs_allowed`.)
  2. A team admin can switch Agent trust in Settings, Team. A member sees it read only.
  3. Credential link: on the desktop, link a team entry to a credential in the same team vault. It syncs to a second device with the credential intact. (The server now refuses a link to a credential in another vault, error 23503. Unit tests cover the refusal. This is the only check on the real server.)
  4. Index: the Conduit Desktop project's `transactionLogs` collection still has the index named `_cw_transaction_id_order` (`{transactionInternalId:1, _id:1}`). Ask the lead for the one-line check. Do it again after every Appwrite upgrade.
  5. Load: run `uptime` on the server. Load should be well under the 8 cores. The database is the busy part. The relay adds nothing to it: it checks only the signed relay tokens the `api` hands out (`relay_token`), so the database sees one token request per link every few minutes, not a check per phone connect.
- Works when: all five pass. If 1 fails with "refused" for Pro, go back to step 6.
- Source: [OVERNIGHT-2026-12-03.md](OVERNIGHT-2026-12-03.md) "Before any release"; [findings/prod-database-load-2026-12-07.md](findings/prod-database-load-2026-12-07.md) line 30; [findings/084-lean-relay-check.md](findings/084-lean-relay-check.md) "Production server".
- Gap: the sources give no written script for check 3 on production, or for the index check. The steps above are my reading of them.

---

## Part 3. Relay

### 9. Build the relay image

- Needs: nothing. Runs with: 7, 8.
- Do: `docker build -t conduit-relay relay/` from the desktop repo. On this Mac use the OrbStack context. The image builds the relay to plain JavaScript and runs `node dist/main.js`. That is why 256 MB is enough: about 100 MiB at 1,000 streams.
- Works when: the build ends cleanly and the container starts and answers `GET /v1/relay/health` with 200.
- Source: [docs/RELAY.md](../../../RELAY.md) "Running it"; [findings/relay-load-2026-12-09.md](findings/relay-load-2026-12-09.md).

### 10. Full-size load run on a test relay

- Needs: 9. Runs with: 7, 8, 11.
- Do: on a server sized like production (8 cores, shared), start a **second** relay from the same image with the same limits. Never aim this at the production relay, and never give it production's key.
  1. Make a test-only token key on the load machine:
     ```
     node -e "const {generateKeyPairSync}=require('node:crypto');console.log(generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"
     ```
  2. Start the load from the desktop repo. It checks the relay's health first, prints the `RELAY_TOKEN_PUBLIC_KEY` for that key and stops when the relay does not answer:
     ```
     node relay/scripts/load.ts --relay-url wss://<test relay>/v1/relay --token-key <test key> --pairs 1000 --duration 30m
     ```
  3. Start (or restart) the test relay with that `RELAY_TOKEN_PUBLIC_KEY`, `RELAY_MAX_SOCKETS=4000` and `RELAY_MAX_SOCKETS_PER_USER=40` (at least 2 x pairs + 200, and 2 x pairs-per-user + 4), and `RELAY_UPGRADE_BURST=100000` with `RELAY_UPGRADE_REFILL_MS=1` (all the script's sockets come from one address), then run step 2 again.
  If the certificate is from a private authority, set `NODE_EXTRA_CA_CERTS=/path/ca.pem` for the script. While it runs, watch `docker stats` on the server for CPU: the script reads only the relay's memory.
- Also check: whether the production function executor has a 128 MB PHP memory limit. On the local stack it ran out at that size during a reconnect storm, back when the relay checked sessions with the backend. The relay no longer calls the backend, but every link now asks the `api` for its tokens (`relay_token`), which runs on that executor, and production is not checked.
- Works when: no lost frames, no socket errors, relay memory under 256 MB, relay CPU under half a core (50 percent). The script checks the relay's health first and stops if it does not answer.
- Clean up: stop the load script, then remove the test relay and its container, and throw away the test key.
- Source: [docs/RELAY.md](../../../RELAY.md) "Load script" and "Aiming at a relay that is already running"; [findings/084-lean-relay-check.md](findings/084-lean-relay-check.md) "Still open"; [issues/101-phone-phase-final-integration-check.md](issues/101-phone-phase-final-integration-check.md).
- The relay makes no backend calls, so this run covers all of its work. The `api` side of links (`relay_token` every few minutes per link) is covered by step 8, item 5.

### 11. Deploy the production relay

- Needs: 5, 7, 9. Run 10 first if you can, so you know the size is right. Runs with: 8.
- Do: run the image as one more container beside the backend, behind the existing proxy.
  - Settings (names only, the full list is in `docs/RELAY.md` "Settings"; the relay reads only `RELAY_*` variables and calls no backend): `RELAY_LOOKUP_PUBLIC_KEY` and `RELAY_TOKEN_PUBLIC_KEY` (the two public halves from step 5; the relay refuses phones and computers without a pass signed by the relay key), `RELAY_TRUSTED_PROXIES` (the address or range the proxy reaches the container from, for example the proxy network's subnet; without it every client counts as the proxy's address and all users share one upgrade allowance). Limits: half a core, 256 MB.
  - Proxy: route the path `/v1/relay` to port 8080 of the container. The local stack's route is in `docs/RELAY.md` for a pattern. The production proxy and monitoring settings are kept outside this repo.
  - Monitoring: a health check on `/v1/relay/health` through the proxy, and an uptime alert that emails you, like the existing `/v1/health/version` alert.
- Deploy this together with step 7's relay variable: a relay with the token key and an `api` without the signing key (or the other way round) refuses every link.
- Works when: `<production endpoint>/relay/health` answers 200 with the counts, and the uptime alert is set up. A phone cannot pair against production until this is true.
- Source: [README.md](README.md) D15; [docs/RELAY.md](../../../RELAY.md) "Settings", "Health and stopping"; [findings/084-lean-relay-check.md](findings/084-lean-relay-check.md).

---

## Part 4. Phone

### 12. Make the TestFlight build

- Needs: 2, 4, and build team jobs B1 and B2. Runs with: 7 to 11.
- Do:
  1. Open the project by its full path, on the branch `advenimus/headless-remote`: `<iOS repo>/ConduitiOS.xcodeproj`.
  2. Check the version reads 1.3.0 and the build number is above the last upload.
  3. Product menu, Archive. Then Distribute App, App Store Connect, Upload.
  4. In App Store Connect, wait for processing, then add yourself and your test devices in TestFlight.
- Heads up: a TestFlight copy uses the same app id as the App Store copy, so it replaces that copy on the device while you test (Apple behaviour, not in our docs).
- Works when: the build shows in TestFlight as ready to test and installs on the iPad. Open it once: the What's New screen reads 1.3.0.
- Source: [TESTING.md](TESTING.md) section 6, "101 TestFlight device check"; `issues/097-push-with-press-and-hold.md` item 3.

### 13. TestFlight check on the iPad

- Needs: 7, 8, 11, 12. Runs with: Part 5.
- Host: the desktop at the final commit, run against production with `npm run dev:electron:prod` from the desktop repo (it uses the production data folder on this Mac). If you have already cut the beta, the beta works too. Sign the host in with a Pro or Team test account.
- Do, with the same account on the iPad:
  1. Scan the host's QR code from Settings, Remotes. The short codes match on both screens and the host lists the iPad.
  2. Open Chats (Touch ID or passcode). Start a chat from the iPad and watch a reply stream in.
  3. Make the agent ask a question. A push arrives that says only "Your agent needs you", with no computer, chat or work named. Touch and hold it: the real question shows. Answer Allow once from the notification.
  4. Ask another question, answer it on the Mac first. The notification then says "Already answered".
  5. Remove the iPad in Settings, Remotes on the desktop. The iPad shows its "removed" screen.
  6. Sign in a Free account on the iPad: tapping Chats shows the plan sheet from step 3.
  7. With a hardware keyboard on the iPad: Return sends, Shift+Return makes a new line, Esc stops a running reply.
  8. Close the app and make the agent ask a question: the app icon shows a count. Answer on the Mac: the count clears. If you answered the notification prompt on an older build, turn on Badges for Conduit in the Settings app first.
  9. Start a terminal chat on the Mac: the iPad's chat list shows it greyed, with "Terminal chat. Opens only on <host>.", and it does not open.
  10. Press and hold the app icon and pick New chat: Chats opens behind its lock. With two Conduit windows open on the iPad, tap a notification: Chats opens in one window only.
- For the lock screen part, set Conduit's Show Previews to Always for the run. With "When Unlocked" the locked screen hides the text on purpose (D24 d). Set it back after.
- Works when: all ten pass, and the push in 3 came through production APNs (not the dev sandbox). This is the proof for 097 production, 101 and the whole phone path.
- If it fails: write down what you saw, with the time. The lead reads the relay log and the server log. Do not rerun to polish it.
- Source: [issues/101-phone-phase-final-integration-check.md](issues/101-phone-phase-final-integration-check.md); [issues/097-push-with-press-and-hold.md](issues/097-push-with-press-and-hold.md) "Proof"; [findings/097-run/README.md](findings/097-run/README.md).

### 14. Final short iPhone check

- Needs: 13 (use the same TestFlight build and the same host). Runs with: Part 5.
- Do, on your iPhone:
  1. Face ID: opening Chats asks for Face ID. Answer an always-ask question: it asks Face ID before it signs (093 and 094a).
  2. Cellular: turn Wi-Fi off. Pair a second time, or open the existing pairing, over cellular. Chats load and an answer reaches the host (084 and 085 real network).
  3. Switch from Wi-Fi to cellular while a chat is open. The link comes back on its own.
  4. Relay passes (needs steps 7 and 11 with the relay keys): pair; scan a QR code made by another account (refused); keep Chats open more than 5 minutes (the link stays up); remove a pairing; sign out and back in.
  5. A question with a long action: the card scrolls to show all of it, and its notification offers only Open chat.
  6. Type a real team recovery code in capitals: it is accepted.
  7. SSH and RDP: the first connect asks to trust the server; Always trust remembers it; a changed key is refused until you accept it; Cancel connects nothing.
  8. Web: an entry host with a self-signed certificate and the switch on loads; a link to another self-signed host still shows the error. SSH: a wrong password ends at once with "SSH authentication failed".
- Dropped on purpose (2026-12-09): the steps after enrolling another face. The access control is read in code and has unit tests.
- Works when: all eight pass.
- Source: [TESTING.md](TESTING.md) section 4 and "Testing approach"; `<iOS repo>/docs/MUTATION_TESTING.md` line 93.
- Gap: section 4 of TESTING.md still lists "after enrolling another face" for this row, but the testing approach says to drop it. I followed the approach.

---

## Part 5. At your Mac

Do these any time. They run with each other and with Parts 2 to 4. Each needs you at the Mac.

### 15. Real VNC check on this Mac (071 and 059)

- Needs: Screen Sharing turned on in System Settings, and a Mac user password. Runs with: all of Part 5.
- Do: follow the owner's check list in the VNC finding (about 15 minutes). In short: install `rfb2@1.1.0` in a scratch folder, save the check script, and run each line with plain `node` and again inside Electron. The password goes in `VNC_PASSWORD`, never on the command line. Step 4 of the list is the macOS one: user login, picture, typing into TextEdit, and clipboard. Then a wrong password once, which must fail with `AUTH_FAILED`, not hang.
- Works when: you send back the printed lines and the PNG. Then the lead merges 071.
- The Windows half (step 5 of that list) goes with step 23.
- Source: [findings/059-vnc-in-the-main-process.md](findings/059-vnc-in-the-main-process.md) "The owner's check list"; [TESTING.md](TESTING.md) section 1.

### 16. Real Touch ID at app start (064)

- Needs: a packaged or dev build with a personal vault that has Quick Unlock on and is trusted. Runs with: Part 5.
- Do: quit Conduit, open it again. The start unlock prompt lists the trusted vault. Choose Touch ID and touch the sensor. Also cancel once.
- Works when: one real Touch ID touch opens every listed vault, and cancel leaves them locked. Tests use a stand-in, so this is the only real check of the prompt.
- Source: `issues/064-start-unlock-macos.md`; [OVERNIGHT-2026-12-03.md](OVERNIGHT-2026-12-03.md) checklist item 3.
- Gap: no step-by-step script is written. These steps are my reading of how start unlock works.

### 17. Tray alerts and Start at login (072)

- Needs: a signed packaged build on this Mac. Runs with: Part 5.
- Do: with the window closed, make a question wait. Look at the macOS notification: Once, Deny and Open chat show. Turn on Start at login, log out and in, and see Conduit start in the tray.
- Works when: the alert looks right and Conduit starts at login.
- Source: [OVERNIGHT-2026-12-03.md](OVERNIGHT-2026-12-03.md) checklist item 4; `issues/072-running-from-the-tray-macos.md`.

### 18. Screen lock, sleep, and a question left open (076, 061, 031)

- Needs: the local Appwrite running, at the Mac. Runs with: Part 5.
- Do, 076 and 061 step 6 (about 15 minutes). In Terminal:
  ```
  cd <desktop repo>
  npm run appwrite:start
  npm run build && node scripts/soak/package-test-copy.mjs --out /tmp/conduit-soak-app
  node scripts/soak/run-soak.mjs --app /tmp/conduit-soak-app/mac-arm64/ConduitSoak.app --minutes 10 --owner-lock-sleep
  ```
  When it prints `NOW`, lock the screen (Control-Command-Q), wait 1 to 2 minutes, unlock. Then Apple menu, Sleep, wait 1 to 2 minutes, wake, unlock. Note any Keychain prompt.
- Then 031: leave a Claude question waiting in a chat, sleep the Mac, wake it and answer. This one has no script in the sources. Ask the lead to set it up with real Claude.
- Works when: the soak ends with `Screen lock and sleep check: PASS`, no Keychain prompt appeared, and the waiting question could still be answered.
- Clean up: control-C ends the run and cleans up. If a second control-C was needed, run `pgrep -fl ConduitSoak`, quit what is left, and `rm -rf /tmp/cs-*`.
- Source: [findings/076-soaks.md](findings/076-soaks.md) "Owner's check"; [findings/061-keychain-gap-and-team-vaults.md](findings/061-keychain-gap-and-team-vaults.md) step 6; [findings/031-claude-provider-checks.md](findings/031-claude-provider-checks.md) "Not verified".
- Your call: the 076 soak already passed and is merged. The notes call this lock and sleep check optional.

### 19. Real Codex chat (032 and 082)

- Needs: Codex signed in on this Mac (done 2026-12-08, free plan). Runs with: Part 5.
- Do: one short real Codex chat that makes the model call a Conduit tool. Keep it small, one chat at a time. Parallel turns and plan-limit checks have to wait for a paid plan.
- Works when: the model calls a Conduit tool, a question appears and you can answer it, and the reply is saved.
- Source: [findings/032-codex-provider-checks.md](findings/032-codex-provider-checks.md) "Still open"; [TESTING.md](TESTING.md) section 6.

---

## Part 6. Publish

The plan is private because the repo is public and the plan describes the secret leak fix. Anything pushed there, a beta included, tells the world.

### 20. Say it is ready

- Needs: 1 (or your decision to ship without it), 3, 4, 8, 11, 13, 14, and at least 15 for 071. Steps 16 to 19 are your call.
- Do: tell the lead "the rework is ready to publish". Nothing goes to the public repo before you say this.
- Works when: the lead merges the private branch to `main` and pushes. Ask for a last full check first: type check, build, and the unit tests.
- Source: [issues/082-desktop-final-integration-check.md](issues/082-desktop-final-integration-check.md); [issues/101-phone-phase-final-integration-check.md](issues/101-phone-phase-final-integration-check.md) ("Nothing is pushed to the public repo until the owner says it is ready"); [TESTING.md](TESTING.md) section 6.

### 20a. Deploy the website change

- Needs: 20. Must be live **before** step 21.
- Do: in the website repo, push branch `build/signin-state` (2 commits: the sign-in hand-off carries the app's check; team invitations match a confirmed email only), merge it to `main`, and let Vercel deploy production.
- Why first: the new desktop asks "Sign in to Conduit as X?" on every sign-in until the website sends the check back. It still works, but users see an extra question.
- Works when: signing in from a dev build of the new desktop asks nothing, and a sign-in link opened by hand with no check asks first.
- Source: website `build/signin-state`; [docs/APPWRITE.md](../../../APPWRITE.md) "Sign-in hand-off".

### 21. Cut the beta

- Needs: 20, 20a, B3, the beta notes file. Backend live (steps 7 and 8). Runs with: nothing.
- Do: set `package.json` to `0.19.0-beta.1`, merge the beta notes file `docs/releases/v0.19.0-beta.1.md` first, then tag `v0.19.0-beta.1` and push the tag.
- Works when: the GitHub release is a pre-release with the Mac, Windows and Linux installers, and the Mac one is signed and notarized.
- Why a beta: your 2026-12-03 decision (D13) sends a beta to your Windows and Linux VMs at the end. The macOS notarized check (step 22) also needs the CI build. Ship a beta only when its backend changes are live (`docs/BETA_CHANNEL.md`).
- Your call: an older note says one big release with no betas. D13 and ticket 102 both need a CI build, so I kept the beta. If you skip it, steps 22 to 24 move to the final release build, and any fix they find ships as 0.19.1.
- Source: [docs/releases/README.md](../../../releases/README.md) "Betas"; [docs/BETA_CHANNEL.md](../../../BETA_CHANNEL.md); [README.md](README.md) D13.

### 22. macOS notarized build check (102)

- Needs: 21. Runs with: 23, 24.
- Do: install the beta on the Mac, then in Terminal:
  1. `npx @electron/fuses read --app /Applications/Conduit.app` says `RunAsNode is Disabled`.
  2. `codesign -dv --entitlements - /Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp` shows identifier `com.conduit.agent-helper`, the runtime flag, and only the `allow-jit` entitlement. `spctl -a -t exec -vv` on the same file says accepted, Notarized Developer ID.
  3. A Claude chat and a Codex chat each use a Conduit tool.
  4. An old `~/.claude.json` `conduit` entry that ran Conduit with `ELECTRON_RUN_AS_NODE` is rewritten to the helper after the first launch, with a `.conduit-backup-*` file next to it.
- Works when: all four pass.
- Source: `issues/102-agent-helper-as-its-own-signed-program.md` "What the owner checks with the beta".

### 23. Windows VM checks

- Needs: 21. Runs with: 22, 24.
- Do: install the beta on the Windows VM and work through the lists. Two standard accounts are needed for the agent link and terminal pipe rows.

  | What | List |
  |---|---|
  | Tray, hidden web session, Start at login, toast (W1 to W7) | [findings/057-058-windows-linux-from-docs.md](findings/057-058-windows-linux-from-docs.md) |
  | Agent link A1 to A8, terminal pipes T1 to T6, Windows Hello H1 to H13 | [findings/060-windows-hello-from-docs.md](findings/060-windows-hello-from-docs.md) |
  | Helper `conduit-mcp.exe`: setup dialog path, a chat uses a tool, `ping -t` ends with its tab, Defender does not block it | `issues/102-agent-helper-as-its-own-signed-program.md` |
  | VNC: login, picture, typing, clipboard on TightVNC, UltraVNC or RealVNC (step 5 of the VNC list) | [findings/059-vnc-in-the-main-process.md](findings/059-vnc-in-the-main-process.md) |
  | RDP helper on FreeRDP 3.34.2: connect to a Windows host, accept its server key on first connect, and see a changed key refused. The Windows helper build was not tested before the beta | `docs/BUILD_FREERDP.md` |
| RDP soak, 30 minutes and 2 hours (needs a Windows RDP host) | [findings/076-soaks.md](findings/076-soaks.md) line 29 |

- Works when: each row passes, or you wrote down the failure. Items W8 to W11 are replaced by the agent link rows.
- Source: [TESTING.md](TESTING.md) section 5.

### 24. Linux VM checks

- Needs: 21. Runs with: 22, 23.
- Do: install the beta (AppImage and deb) on Ubuntu, Fedora and KDE, on Wayland and X11, and work through the lists:
  - L1 to L9: tray host, hidden web session, the autostart file pointing at the AppImage, notification click, no-keyring note (104), and `node scripts/verify/run.mjs trust chats external-agents`. In [findings/057-058-windows-linux-from-docs.md](findings/057-058-windows-linux-from-docs.md).
  - Helper: a Claude chat uses a Conduit tool and `resources/agent-helper/conduit-mcp --version` prints its version (`issues/102-agent-helper-as-its-own-signed-program.md`).
  - Optional: VNC clipboard both ways on a real desktop (`findings/059-vnc-in-the-main-process.md`).
- Works when: each row passes, or you wrote down the failure.
- Source: [TESTING.md](TESTING.md) section 5.

### 25. Release desktop 0.19.0

- Needs: 21 to 24 done and any fixes they found merged; B3 and B4. Runs with: nothing.
- Do:
  1. Set `package.json` to `0.19.0`. Check `docs/releases/v0.19.0.md` still matches what shipped.
  2. Merge the 0.19.0 What's New entry and `demo.gif` (B4) to `main`. The app fetches them from the public `main`.
  3. Merge to `main`, then tag `v0.19.0` and push the tag. Do not add the Downloads table. The workflow adds it.
- Works when: the GitHub release shows the 0.19.0 notes with the installers, and an installed copy offers the update and shows What's New with the GIF.
- Source: [docs/releases/README.md](../../../releases/README.md); `.github/workflows/release.yml`.

### 26. Send iOS 1.3.0 to App Store review

- Needs: 1 (or your decision), 3, 4, 12 to 14, and 25 (so a computer that can pair exists). Runs with: nothing.
- Do: in App Store Connect, pick the TestFlight build for 1.3.0, fill in the What's New text (the app's own is in `WhatsNewCatalog.swift`), and submit for review. Choose manual release, as with 1.1.1.
- Works when: Apple approves it. Then release it by hand, after step 25 is live, so nobody pairs a phone with a computer that cannot answer.
- Source: `<iOS repo>/ConduitiOS/Features/WhatsNew/WhatsNewCatalog.swift`; [TESTING.md](TESTING.md) section 6.

### 27. After the release

- Needs: 25 and 26. 
- Do:
  1. Watch the relay uptime alert and the relay logs for the first day. Many `4401` closes in a row mean relay tokens run out or are refused: check that the relay's `RELAY_TOKEN_PUBLIC_KEY` is the public half of the `api`'s `CONDUIT_RELAY_SIGNING_KEY`, and that `relay_token` answers.
  2. Remove what you made for testing: the test relay, any test accounts on production, and the `/tmp/conduit-soak-app` copy.
  3. Repeat the index check (step 8, item 4) after the next Appwrite upgrade.
  4. Move the finished rows in [TESTING.md](TESTING.md) to "Done since" with the date and where each ran.
  5. One release after 0.19.0 ships, delete the old encrypted chat files, `conduit-chat.db`, in each user's Conduit data folder. 0.19.0 no longer creates, opens or changes them, and leaves any that exist on disk. Deleting them needs a small one-time cleanup at start, which waits for that later release.
- Open and not built, from TESTING.md "Notes": team entries left under folders deleted before 2026-12-09 stay live on the server, and cleaning them needs your approval. The iOS app has no credential picker.

---

## Later: decisions and clean-up

### 28. Team key trust beyond first sight (decision)

- Today each computer pins a teammate's key the first time it sees it and refuses a changed key until the user compares safety numbers. A server that lies before the first sight is not caught.
- Decide: keep it, or build a signed key history that every app checks (needs iOS work). Also decide when to raise `app_config.min_app_version` so older desktops, which still share team vault keys without these checks, can no longer open team vaults.
- A new desktop cannot approve a new computer still on 0.18.x (no code to type). Tell users to update the new computer first.

### 29. Sealed records and staging (decisions)

- Sealed records: entry details such as host and user name are stored unencrypted, and the agent typing rule only guards the worst path. The full fix seals them with the vault key. It changes the vault format on desktop and iOS, so it needs its own spec.
- `conduit-staging`: the move-to-Appwrite runbook said to delete it after the cutover. It still holds a copy of production data, and the website's preview builds use it. Decide to delete it, or keep it and deploy to it with every production deploy (S3).
- VNC has no server identity check; adding one needs a change to the VNC library.

### 30. Clean-up after the release

- Watch the seven first-run tour videos once (Help > Getting Started), in dark and in light mode. The tour and What's New show the capture of the window's mode, so each is recorded in both. Record them again after any layout change, from the branch that will ship: `node scripts/verify/capture-tour.mjs` (the seven clips, `<clip>.webm` and `<clip>-light.webm` in `src/assets/onboarding/`, needs the local Appwrite for the sync and team clips) and `node scripts/verify/capture-whatsnew-chat.mjs` (this release's `demo.gif` and `demo-light.gif` in `release-notes/v<version>/`, and the tour's two chat stills). Keep `"hasLightMedia": true` on the release in `release-notes/manifest.json`.

- Delete the S1 backup once the release has run a week without trouble.
- Make sure no deploy key older than a day is left in either project's API keys list.

## Gaps and conflicts found while writing this

- The beta: your earlier choice was one big release with no betas, but D13 and ticket 102 need a CI build for the VMs and the notarized check. I kept the beta (step 21).
- TESTING.md section 4 still asks for the "after enrolling another face" step on the iPhone. The testing approach dropped it. I followed the approach (step 14).
- `docs/APPWRITE.md` says never seed production, but production plan rows need `pairing_enabled` and `scheduled_chats_enabled`. No source says how to add them, so step 6 says by hand. The production table in that doc lists `scheduled_chats_enabled` but not `pairing_enabled`.
- The iOS Release entitlements have no push setting, and the iOS version is 1.2.1 while What's New says 1.3.0 (B1, B2).
- The desktop version is 0.18.4-beta.2 and there is no 0.19.0 in-app What's New entry or GIF yet (B3, B4).
- No saved script tests the real Appwrite session checks under load, and no command checks the production executor's PHP memory limit (step 10).
- No written production check for the credential link rule, the index check, 064 Touch ID, 072 tray, or 031 sleep (steps 8, 16, 17, 18).
- The iPad screenshots for step 4 are not saved anywhere the sources name.
- 076 lock and sleep is listed open in TESTING.md, but the finding itself calls it optional.
