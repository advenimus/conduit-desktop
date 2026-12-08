# 076 findings: soaks of 30 minutes and 2 hours on a packaged, signed macOS build

Soak for ticket [076](../issues/076-soaks-of-30-minutes-and-2-hours-on-a-packaged-signed-macos-b.md), after [067](../issues/067-web-sessions-in-a-hidden-session-host-window-macos.md), [068](../issues/068-agent-rdp-sessions-attach-to-a-window-opened-later.md), [070](../issues/070-agent-vnc-tools-work-with-no-view.md), [071](../issues/071-vnc-view-as-a-frame-viewer.md) and [072](../issues/072-running-from-the-tray-macos.md). Run 2026-12-08 on the integration branch at a81a839 plus the branch `build/076-soaks` (Electron 44.4.5, macOS 27.3, Apple Silicon).

## Verdict

**Pass, with two faults found and fixed on this branch.** Over 2 hours with the window closed to the tray, a packaged, Developer ID signed copy of the app ran web, VNC, shell, SSH and a terminal chat for two agents: 1,212 task runs (each one to four tool calls or checks), none failed, no failed capture (480 web and VNC screenshots, all good), the web page kept counting at full speed in the hidden session host, no process died or hung, and memory, open files and the main process's heap and handles stayed flat (total resident memory ended 18% lower than after warm-up; open files 167 in the main process from minute 5 to the end). The window opened again at the end with the trusted vault and every live session, and the app quit cleanly in 0.5 s.

- **Fault 1, fixed:** every session the app closed without the user (an agent's `connection_close`, a chat's sessions closing, a lock of one vault) left a dead tab in the window: 24 after 2 hours, one per SSH session the agent opened and closed.
- **Fault 2, fixed:** every quit with something open threw `Uncaught exception: Tray is destroyed`.
- **Not run:** RDP (no Windows host and no FreeRDP helper here), screen lock and sleep (the owner's Mac is in use: the check below takes about 15 minutes).
- **Caveat:** the 30-minute run had its window shown from outside the run after 4 minutes (most likely a Dock click), so it mostly measured a visible window; the 2-hour run kept the window closed the whole time and is the soak that counts.

## The build under test

- **A test-only copy, real app code.** `npm run build`, then `node scripts/soak/package-test-copy.mjs --out <folder>`: electron-builder 26.16.1 with the release config (fuses, hardened runtime, `build/entitlements.mac.plist`, the agent helper signed as its own program by `scripts/mac-sign.cjs`), renamed `ConduitSoak` (`com.conduit.soak`), no `conduit://` scheme and no `.conduit` document type in `Info.plist`, no update feed (`app-update.yml` absent, so the updater fails fast), its own Local Network identity (LC_UUID derived from `com.conduit.soak`). Electron came from the local `node_modules`, so nothing was downloaded.
- **Signed with the owner's Developer ID**, no prompt: the key's access list allows `/usr/bin/codesign` (read with `security dump-keychain -a`, which shows access lists and no secrets), and the script first signs a scratch file with a 20 second limit. `codesign -dvv`: `Authority=Developer ID Application: Christopher Vautour (JBTB5G7DRQ)`, `flags=0x10000(runtime)`. No secure timestamp (that would contact Apple), not notarized, nothing uploaded. Fuses as released: RunAsNode, NodeOptions and NodeCliInspect off; asar integrity and OnlyLoadAppFromAsar on.
- **Two changes for test only, both in the copy, never in the repo's build:**
  1. Packaged builds always use production. The copy's compiled `resolveEnvironment` returns `preview` instead, so it talks only to the local Appwrite (`http://localhost:8085/v1`, project `conduit-dev`) and uses the `conduit-dev` data folder. The script refuses to package if that one line has changed.
  2. The copy's entry (`scripts/soak/entry.mjs`) keeps it off the owner's machine as the live harness's launcher does: its own appData under the run's root, `conduit://` registration and global shortcuts no-ops, the stale-MCP reaper's `ps` scan blank, only loopback interfaces visible (so the Local Network probe never raised the system's alert for a new app identity), no focus stealing or Dock bounce, desktop notifications logged instead of shown, the provider stand-ins for every `claude`/`codex` start. It also logs the app's own events (window show and hide, activation, process gone, power and lock events) and every minute writes `app.getAppMetrics()` per process with what each renderer shows. Then it loads the real `main.js`.
- **Run as** `ConduitSoak --use-mock-keychain --remote-debugging-port=<port>` with `HOME` and appData under `/tmp/cs-*`. The mock keychain is needed because `HOME` is moved; the real login keychain with the screen locked is the owner's check below (and 061's step 6). The packaged app turns Node's inspector off, so the driver uses the DevTools protocol of the window's page: the renderer's own IPC and DOM, nothing in the main process.

## What the soak did

`node scripts/soak/run-soak.mjs --app <ConduitSoak.app> --minutes <n>` (all in the repo, reusing the live harness):

- A Pro test user on the local Appwrite, signed in through the `conduit://auth/callback` hand-off delivered by a second launch of the copy (the `second-instance` path; no LaunchServices). A synced personal vault created and trusted (`vault_trust_grant`), an SSH entry and a VNC entry saved in it.
- Sessions: two web sessions on local pages that count ten times a second; VNC on the harness's TigerVNC container (OrbStack, `127.0.0.1` only), opened by the agent from its entry; a local shell; SSH to the harness's recording server, opened, typed into and closed by the agent every 5 minutes; a terminal chat in the Chat tab running the Claude stand-in, which calls Conduit's tools through the MCP config the app wrote, so through the packaged agent helper.
- **RDP: not run.** No Windows host is reachable here (the harness has none; `PROMO_RDP_HOST` is unset) and there is no FreeRDP helper build on this Mac (`freerdp-helper/bundle/darwin` absent in this worktree and the integration checkout), so the copy ships without it.
- Then the window was closed (the same `close` handler as the close button) and two agents worked with no window: the outside agent (an MCP client through the copy's own `agent-helper/conduit-mcp`) read the counter and screenshotted page A every 30 s, navigated page B every 5 min, screenshotted VNC every 30 s, typed and clicked in VNC every 60 s (checked on the server's `xev` log every 5 min), ran `echo` in the shell every 60 s, listed entries every 60 s; the terminal chat called `entry_list`, `website_read_content` or `connection_list` every 2 min.
- Every minute: RSS, CPU (% of one core, from `ps` CPU time) and open files (`lsof`) of every process in the app's tree and of the agent helpers, screen lock state, sleep gaps. At the end the window was opened again by a second launch, screenshotted, and the app quit with SIGTERM (the copy's entry turns it into `app.quit()`).
- Clean-up after each run, checked: the app and its helpers gone (`pgrep` empty), `/tmp/cs-*` removed, the test user and its cloud copies deleted (no `verify-soak*` user left on the stack), the VNC container and its image removed.

## Results

Raw results (`summary.md`, `samples.jsonl`, `app-metrics.jsonl`, `results.jsonl`, `main.log`, `renderer.log`, `window-reopened.png`) are in the session scratch folder `/private/tmp/claude-501/s/996511608494/scratchpad/` (`soak-30m/`, `soak-2h/`, `soak-fixed/`), which a reboot may clear. The test copy last built is `/private/tmp/claude-501/s/996511608494/scratchpad/soak-app/mac-arm64/ConduitSoak.app` (with both fixes).

### 30 minutes

`soak-30m/` (2026-12-08 14:21 to 14:51 UTC). 30 samples, 301 task runs, **0 failed**. The window was closed at the start, then shown from outside the run at minute 4 and closed again at minute 29 (see Odd things), so from minute 4 the main window's renderer drew a visible window.

| Role | Processes | After warm-up MB | End MB | Max MB | CPU avg % | CPU max % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| main | 1 | 285.5 | 241.7 | 287.5 | 1.0 | 1.5 |
| renderer (main window) | 1 | 209.0 | 285.8 | 285.8 | 12.0 | 15.8 |
| renderer (web session) | 2 | 196.7 | 185.3 | 199.1 | 2.6 | 3.2 |
| renderer (session host) | 1 | 82.4 | 72.3 | 82.4 | 0 | 0 |
| gpu | 1 | 100.1 | 80.8 | 109.2 | 7.8 | 10.2 |
| network | 1 | 50.5 | 43.6 | 50.7 | 0 | 0.1 |
| agent helper (outside agent and the chat's) | 2 | 152.4 | 126.6 | 156.8 | 0 | 0.1 |
| stand-in (terminal chat) | 1 | 65.3 | 57.9 | 73.4 | 0 | 0 |
| shell | 1 | 3.3 | 3.0 | 3.4 | 0 | 0 |
| **total** | 11 | 1145.1 | 1097.0 | 1171.4 | | |

- Main window renderer CPU: 0 to 1% while the window was closed (minutes 1 to 4), 12% once it showed. Its memory rose from 185 to 286 MB with the window open and six dead SSH tabs (fault 1).
- Open files: main process 168 to 169, all processes 453 to 453. Main process heap 31 to 32 MB, 8 active handles throughout, 4 web contents throughout.
- Latency p50 / p95: web read 5 / 10 ms, web screenshot 49 / 59 ms, VNC screenshot 8 / 13 ms, shell `echo` 9 / 13 ms, SSH open-type-close 29 / 32 ms, terminal chat tool call 254 / 256 ms.
- Error lines: 6 each of `terminal_start` / `terminal_resize` `Session ... not found` (one per SSH open, see Odd things) and the expected missing update feed. No `Tray is destroyed` (fault 2 was already fixed in this build; the trial run before the fix had it).

### 2 hours

`soak-2h/` (2026-12-08 14:54 to 16:54 UTC). 120 samples, 1,212 task runs, **0 failed**. The window stayed closed for all 120 minutes (no show event between the close and the reopen at the end), and the screen was never locked and the Mac never slept.

| Role | Processes | After warm-up MB | End MB | Max MB | Trend MB/h | CPU avg % | CPU max % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| main | 1 | 280.1 | 228.4 | 280.1 | -18.8 | 0.6 | 0.8 |
| renderer (main window, hidden) | 1 | 182.2 | 151.7 | 194.5 | -9.4 | 0.1 | 6.8 |
| renderer (web session) | 2 | 190.3 | 174.1 | 190.3 | -4.7 | 1.8 | 2.3 |
| renderer (session host) | 1 | 78.1 | 61.5 | 78.4 | -4.2 | 0 | 0 |
| gpu | 1 | 96.2 | 82.4 | 106.8 | -5.6 | 3.3 | 4.1 |
| network | 1 | 50.3 | 42.3 | 50.6 | -2.2 | 0 | 0 |
| agent helper (outside agent and the chat's) | 2 | 152.2 | 113.0 | 152.3 | -4.8 | 0 | 0.1 |
| stand-in (terminal chat) | 1 | 64.5 | 46.8 | 74.5 | -3.6 | 0 | 0.1 |
| shell | 1 | 3.3 | 3.0 | 3.3 | 0 | 0 | 0 |
| **total** | 11 | 1097.2 | 903.2 | 1104.1 | -53.4 | | |

Total resident memory by time: 1,072 MB at the start, 916 at 20 min, 942 at 40, 931 at 60, 874 at 80, 870 at 100, 903 at 119 (macOS compression moves it; no upward trend in any process).

| Handles | After warm-up | End | Max | Trend /h |
| --- | ---: | ---: | ---: | ---: |
| open files, main process (lsof) | 167 | 167 | 175 | 0.1 |
| open files, all processes (lsof) | 448 | 447 | 456 | -0.1 |
| main process JS heap, MB (in app) | 30.8 | 33.6 | 33.7 | 1.1 |
| main process active handles (in app) | 9 | 8 | 9 | -0.1 |
| main process web contents (in app) | 4 | 4 | 4 | 0 |

| Task | Every | Runs | Failed | p50 ms | p95 ms | Max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| web read (counter must have moved on) | 30 s | 240 | 0 | 5 | 10 | 106 |
| web screenshot | 30 s | 240 | 0 | 44 | 64 | 103 |
| web navigate, then read | 5 min | 24 | 0 | 1019 | 1026 | 1036 |
| entry list | 60 s | 120 | 0 | 2 | 5 | 27 |
| shell `echo` | 60 s | 120 | 0 | 7 | 13 | 43 |
| SSH open, type, close | 5 min | 24 | 0 | 26 | 32 | 37 |
| VNC screenshot | 30 s | 240 | 0 | 7 | 12 | 36 |
| VNC type and click | 60 s | 120 | 0 | 5 | 11 | 47 |
| VNC keys reached the desktop (`xev`) | 5 min | 24 | 0 | 106 | 231 | 345 |
| terminal chat tool call | 2 min | 60 | 0 | 253 | 257 | 258 |

- The web page counted at about 10 per second at every read (no throttling in the hidden host; `getBackgroundThrottling()` false on the host and both pages, true only on the hidden main window).
- CPU with no window: about 6% of one core for the whole app (web pages 1.8, GPU 3.3, main 0.6), all of it the two counter pages and their screenshots.
- App events: only the run's own close at the start and reopen at the end. No `render-process-gone`, `child-process-gone`, `unresponsive`, notification or tray count change.
- Error lines: 24 each of `terminal_start` / `terminal_resize` `Session ... not found` (one per SSH open) and the missing update feed. Nothing else.
- At the end the reopened window listed the trusted vault and every live session, and 24 dead `soak-ssh` tabs (fault 1, this build did not have its fix).

### 12 minutes on the fixed build

`soak-fixed/` (2026-12-08 16:56 to 17:08 UTC), the same run on a copy built from this branch with both fixes. 123 task runs, 0 failed, flags none. The agent opened and closed SSH three times; the reopened window had only its live tabs (`Chat`, `Home`, `soak-vnc`, `Terminal`), no dead `soak-ssh` tab. No `Tray is destroyed` at quit.

## Faults found

1. **A session the app closes leaves a dead tab behind** (fixed on this branch, test first). An agent's `connection_close`, a chat's sessions closing 30 minutes after it is done or when it is archived, and a lock that closes only one vault's sessions closed them in the main process without telling the window. The window had added a tab for each agent-opened session (`session:mcp-created`), so every one stayed, disconnected, with its terminal view held. Evidence: after 30 minutes the reopened window had six `soak-ssh` tabs for six SSH sessions the agent had opened and closed (screenshot `soak-30m/window-reopened.png`), and the renderer logged `Session ... not found` for each. Fix: `AppState.closeSessions`, the app's one session close, now sends `session:closed` for each session it closed; `connection_close` takes that path instead of its own copy; closing a web session sends it too; the window drops the tab with no IPC (`watchClosedSessions`). Tests: `state-close-sessions.test.ts` "tells the window of each session it closed...", `server-closed-tab.test.ts`, `sessionStore-closed.test.ts`.
2. **Quitting threw "Tray is destroyed"** (fixed, test first). Quit destroys the tray first, then closes chats, sessions and vaults; each reports a change and the tray's refresh then set the title on the destroyed tray: `[main] Uncaught exception: Tray is destroyed` on every quit with something open (seen in the first trial run, right after `before-quit`). The tray face now leaves a destroyed tray alone. Test: `tray-face.test.ts` "on %s a tray destroyed at quit is left alone by status changes that come after" (all three systems).

## Odd things, not fixed

- **The window can come back while "running from the tray".** In the 30-minute run the window showed at minute 4 and stayed open until minute 29 with no request from the run; `sync cycle done { reason: 'focus' }` right after it says it took focus. The Dock icon stays while the window is closed and the `activate` handler shows the window, so a Dock click (or a click on the tray) by whoever is at the Mac is the likely cause (assumed: the owner was using the Mac). From the 2-hour run on, the copy logs `activate` and `second-instance` and the run closes again a window opened from outside and counts it; in the 2-hour run that never happened. It means most of the 30-minute run measured a visible window, not a closed one.
- **An agent's session opened while the window is hidden still mounts a tab** in the hidden window, and that tab's `terminal_start` and `terminal_resize` race the agent's quick close (`Session ... not found`, logged by the main process and the renderer). Harmless once the tab goes (fault 1); the agent's tab also becomes the active tab of the user's window, which is existing behaviour.
- `sandbox_extension_issue_file failed for ... ConduitSoak Helper.app/Contents/Resources: 1 (Operation not permitted)` once per second launch. Chromium's own log; nothing failed.
- Resident memory on macOS moves with memory compression: at minute 13 of the 30-minute run every process dropped 10 to 25% at once. Trends below are fitted after a 5 minute warm-up and should be read with that noise.
- Electron's `percentCPUUsage` in `app.getAppMetrics()` reads about 1/16 of the `ps` figure on this Mac (per core of the machine, not of one core). The tables use `ps`.

## Owner's check: screen lock and sleep (about 15 minutes)

Run it at the Mac, from Terminal, with the local Appwrite up and nothing else of Conduit's tests running:

```sh
cd /Users/chris/orca/workspaces/conduit-desktop/headless-remote   # after this branch is merged
npm run appwrite:start
npm run build && node scripts/soak/package-test-copy.mjs --out /tmp/conduit-soak-app
node scripts/soak/run-soak.mjs --app /tmp/conduit-soak-app/mac-arm64/ConduitSoak.app --minutes 10 --owner-lock-sleep
```

1. Wait for `soak starts` and the line that starts with `NOW` (about 1 minute). A `ConduitSoak` icon shows in the Dock and the menu bar; leave its window closed.
2. Lock the screen (Control-Command-Q), wait 1 to 2 minutes, unlock.
3. Apple menu > Sleep, wait 1 to 2 minutes, wake the Mac and unlock.
4. Wait for the run to end (10 minutes after `soak starts`). It prints the summary and ends with `Screen lock and sleep check: PASS` or `FAIL (why)`; the exit code is 0 only on PASS. The full results are in the folder it names (`summary.md`, `main.log`).
5. PASS means: a lock and a sleep were both seen (by the run's samples or by the app's own `power lock-screen` and `power suspend` events), the app kept running, and every task (web, VNC, shell, SSH, terminal chat) worked again after both. A task that failed right after waking but worked on its next run still passes; it shows under Failures.
6. Optional, for 061 step 6: no Keychain prompt should appear at any point (this copy uses the mock keychain, so a prompt would come from something else; note it).
7. Everything it started is removed at the end, test user included. Control-C ends the run early and still cleans up; only a second Control-C leaves things behind (then `pgrep -fl ConduitSoak`, quit what is left from the Dock, and `rm -rf /tmp/cs-*`).
