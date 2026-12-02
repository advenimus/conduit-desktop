# Phasing and migration

Type: grilling
Status: resolved
Blocked by: 09, 10, 11, 12, 13, 15, 16, 17, 19, 20, 21, 23

## Question

In what release slices should this be built, and how do current users move over?

- Release slices for desktop and iOS: what ships first, what each slice must include to be useful on its own, and which slices are free versus paid.
- The terminal-pane chat stays as a fallback for the native chat UI (decided). The open questions are when the fallback kicks in (user choice, automatic on failure, or if a provider objects) and what happens to the six other CLI harnesses: keep, hide, or remove, and when.
- The order that reduces risk most (for example multi-vault and trusted vaults before chats, or chats before the phone).
- What each slice needs from the backend, and which slices need a coordinated desktop and iOS release.
- Each phase must name its tests up front.
- Inherited from Test strategy: each phase must carry its test list (seams and behaviors) and its mutation scope (which security parts it changes, held to the 80 percent mark) as set in `issues/19-test-strategy.md`.
- Apply the rule from Secret references bypass reveal approval: the off-asset secret fix is a must-fix in phase one, kept quiet until shipped because the repo is public.
- Inherited from Multi-vault model: the single-vault refactor (about 110 call sites in 28 files plus about 100 direct uses) is likely the largest build slice and should be an early phase. Team vault last-write-wins with agents writing is left as is unless phasing raises it (see `issues/10-multi-vault-model.md`, Carried to other tickets).
- Inherited from Trusted vault lifecycle: the lock-rule changes (close-to-tray, idle lock and screen lock exceptions for trusted vaults) are an early build slice. Team admin policy for agent trust has no schema field today (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Chat data and session ownership: sequence chat storage, rewind and session ownership (sessions must record vault, entry and owning chat), and carry the limit that saved screenshots can contain secrets, since exact-match scrubbing does not cover them (see `issues/12-chat-data-and-session-ownership.md`, Answer).
- Inherited from External agents under the new trust model: the user approves each external program once and the list is kept in settings; one approval mode applies to all external agents, and its starting value is open; the startup hold after automatic unlock is removed (accepted risk); how a program is identified reliably on macOS, Windows and Linux and what happens when it updates or moves is open; how terminal fallback chats are stored and whether they can be rewound is still open from Chat data and session ownership (see `issues/14-outside-agents-under-the-new-trust-model.md`, Answer).
  - Note (2026-12-02): the per-program approval and the identification question here are history. See the addendum in External agents (14).
- Inherited from Scheduled chats: decide any cap on the number of scheduled chats or runs per plan, and how the paid gate is enforced (see `issues/15-scheduled-chats.md`, Carried to other tickets).
- Inherited from Desktop chat-first layout: the "Left for build-time design" list in `issues/16-desktop-chat-first-layout.md` (Answer) must be placed in the phases.
- Inherited from Pairing and phone identity: decide where the relay service runs and how it is deployed and monitored, whether pairing records and presence still use Appwrite tables, and what happens to pairings when a paid plan lapses (see `issues/13-pairing-and-phone-identity.md`, Answer).

## Answer

Decided with the user on 2026-12-02.

1. **One big desktop release, then the phone.** Chosen over the recommended step-by-step releases.
2. **No betas before the end.** Chosen over the recommended betas as steps finish.
3. **The secret leak fix ships inside the big release**, not as its own earlier update. Chosen over the recommendation. See "Accepted risks".
4. **Build order inside the desktop release:**
   1. Secret rule fix and external agent approval.
   2. Multi-vault app and the new layout.
   3. Native chats for Claude and Codex, with approvals, saved history and rewind.
   4. Trusted vaults and running from the tray with no window.
   5. Scheduled chats.

   Then the phone phase: relay service, pairing, iOS Chats, push.
5. **The six other CLI harnesses are removed.** The terminal fallback offers Claude and Codex only.
6. **The user's own provider programs.** Conduit uses the user's own installed and signed-in Claude Code or Codex. Nothing is shipped inside the app. If none is found, Conduit shows how to install one. Conduit states which versions it supports.
7. **Terminal fallback.** The user can start any chat as a terminal chat. If a native chat cannot start, the app offers one. Terminal chats are not saved by Conduit and cannot be rewound.
8. **When a paid plan ends,** pairings stop working and scheduled chats stop running. Both are kept, and work again on renewal. Desktop chats stay free. No cap on scheduled chats on paid plans.
9. **Other settings.** External agents start in Ask for changes mode (the starting value of the single external agent setting). The desktop keeps its own viewable log of what agents and external agents did. The relay service runs on the same server as the rest of Conduit's backend.
10. **Testing** follows Test strategy (19): every phase names its tests first, test-first with the `mattpocock-skills:tdd` skill, and mutation testing with an 80 percent mark on security parts.

### Accepted risks

Stated plainly. The user accepted it.

- Decision 3: today's shipped app keeps the confirmed secret leak (ticket 20) until the whole desktop rework ships. Keep it quiet until then, because the repo is public.

### Build steps

**Derived.** Everything in this section was worked out from the decisions above and the resolved tickets. It is not a user decision. Each step's "Tests" line takes its list and mutation scope from Test strategy (19). "Security parts" means the set held to the 80 percent mark there.

#### Step 1. Secret rule fix and external agent approval

Note (2026-12-02): External agents (14) has an addendum. One "Allow external agents" switch, off by default, replaces approving each program, and there is no program identification. The per-program and identification items in this step are history. The current plan is in the spec, Step 1.

- **Delivers:** a secret is typed with no prompt only into its own asset (or one set to use that credential, or a web page matching the saved site); anywhere else is an always-ask action. The user approves each external program once, sees the list in settings and can remove one; unknown programs get nothing. The approval rules (Look, Act, Always-ask classes) are checked for every external agent call, under the single external agent mode that starts at Ask for changes, with Conduit's own approval pop-up. The startup hold after automatic unlock is removed. The main process writes the desktop's own viewable log of agent and external agent actions.
- **Implements:** Secret references bypass reveal approval; External agents under the new trust model; Approval rules (classes and always-ask list, as they apply to external agents).
- **Main known risks:**
  - Identifying external programs reliably. Agent identity on the local socket is self-declared today (uuid, pid, client name).
  - The main process keeps no audit log today; direct socket calls leave no trace.
  - The leak stays in the shipped app until the whole release ships (accepted risk above).
  - `website_execute_js` is a normal action, so a page script can read a secret just typed into that page (accepted risk, Approval rules).
  - Output scrubbing is exact-match only. It does not cover screenshots, usernames or one-time codes.
  - Removing the startup hold lets an allowed program use a vault right after an automatic unlock (accepted risk, External agents).
- **Spikes or checks owed:** how to identify a program on macOS, Windows and Linux, and what happens when it updates or moves; every typing handler in `electron/ipc-server/server.ts` that takes a secret reference (not verified in Trusted vault key storage); the Windows pipe's real access rules and socket peer checks.
- **Tests:** the secret typing rule; tool classes, always-ask and per-mode behavior; external agents (unknown refused, allow once, removal, locked vault stays closed, single mode, removed startup hold). Live suites `approvals` and `external-agents`. Mutation scope: the secret typing rule (first in line), approval rules, external agent approval and identification.
- **Still to design during build:**
  - How a program is identified on each OS, and what happens when it updates or moves (from External agents, 14).
  - What the desktop log records, how long it keeps it, and where it is shown (from External agents, 14; map "Not yet specified").
  - Correct the wording in `docs/KNOWLEDGE_BASE.md` and `docs/FEATURES.md` to the new promise (from Secret references, 20).

#### Step 2. Multi-vault app and the new layout

- **Delivers:** several vaults open at once (personal and team, several team vaults), one sidebar section per vault with lock icon and trust badge, one search across open vaults, a warning when locking a vault in use. Sessions record their vault, entry and owner. Every MCP tool call names its vault, and agent writes say which vault they changed. The Free rule of one device per vault stays. Layout 1A: chats left, chat in the middle, vaults right, one rail when narrow, one tab strip, the "Open sessions" list. The chat panes fill in during step 3.
- **Implements:** Multi-vault model; Desktop chat-first layout (shell, sidebar, tab strip); Domain language (terms on screen).
- **Main known risks:**
  - The single-vault refactor: about 110 call sites in 28 files plus about 100 direct uses, so about 210 in all.
  - The sync slot allows one personal vault; personal and team vaults are mutually exclusive today.
  - `closeAllSessions`, the lock reason, idle lock and auto-unlock all assume one vault.
  - Team vault sync is last-write-wins per entry, and agents now write too. Left as is (Multi-vault model).
  - Not verified: iOS behavior with several vaults; server heartbeat and release paths for a device holding several vaults.
- **Spikes or checks owed:** the server heartbeat and release paths with several vaults on one device; the iOS app against an account whose desktop holds several vaults.
- **Tests:** characterisation tests pinning today's behavior before the refactor; vault parameter on tools (MCP layer); per-vault lock closes only its own sessions. Mutation scope: report-only, except any change to approval rules or the secret typing rule, which stays at 80.
- **Still to design during build:**
  - The exact shape of the vault on tool calls: a vault parameter or a vault-qualified entry id (from Multi-vault model, 10).
  - The final name of the vault panel, called "Vaults" in the mockups (from Desktop layout, 16).
  - "Birchwood Clinic" cut short in the 1A vaults panel (from Desktop layout, 16).

#### Step 3. Native chats for Claude and Codex

- **Delivers:** native chats on the user's own signed-in Claude Code (Agent SDK, `canUseTool`) and Codex (`codex app-server`, elicitation requests); a version check, the supported versions stated, and install help when none is found. Per-chat approval modes with inline cards, the "Needs you" view and notifications. Chats saved encrypted on the host, secrets scrubbed, screenshots dropped after 30 days. Rewind in place with a hidden branch, the list of what cannot be undone, and the optional close-sessions box. Session cards, take over, hand back, full tab. One chat per session, sessions closing after 30 minutes idle. Vault reach per chat. Provider fixed per chat. Chats shown paused after a crash. Terminal fallback for Claude and Codex only; the six other CLI harnesses removed. "Start a chat about this asset".
- **Implements:** Claude Agent SDK fit; Codex integration path; Codex sign-in route; Chat data and session ownership; Approval rules (per-chat modes and prompts); Desktop chat-first layout (chat view, approvals, rewind, session tab, terminal chat); Chat app patterns.
- **Main known risks:**
  - Both dormant engines (`ClaudeCodeEngine`, `CodexEngine`) need a rebuild, not reuse.
  - Provider programs change almost daily. The user's install drifts in version, and app-server is labelled experimental.
  - The OpenAI and Anthropic sign-in policy risk, which the user accepted (Codex sign-in route). Ask Anthropic and OpenAI in writing (22) is still open and optional.
  - The Claude SDK's `sessionStore` cannot be combined with file rewind, so Conduit keeps its own record beside the provider's.
  - A stray `ANTHROPIC_API_KEY` silently beats the subscription unless the environment is built by hand.
  - Saved screenshots can hold secrets that scrubbing misses.
  - Pending approvals die with the provider process, so they are asked again after a restart.
- **Spikes or checks owed:** five chats in parallel (memory and CPU); Codex parallel turns on one app-server, removing built-in shell tools, ignoring the user's `config.toml`, tool timeout (60 s in docs, 300 s in source); hours-long waits in `canUseTool`; `resumeSessionAt` on disk; whether plan credits cover SDK-launched Claude Code; the real-provider suite before release.
- **Tests:** provider stand-ins replaying recorded streams (approvals per mode, resume, fork rewind, a process dying mid-approval); terminal fallback through the external agent gate; encrypted storage, scrubbing, the 30-day screenshot drop, rewind with a hidden branch, session ownership and waiting on single-connection assets, restart recovery with approvals asked again. Live suites `chats` and `approvals`; the real-provider suite before release. Mutation scope: approval rules (modes, "This asset in this chat" scope, first answer wins, no timeout), chat storage encryption and scrubbing.
- **Still to design during build:**
  - How to handle and tell the user that saved screenshots can hold secrets (from Chat data, 12).
  - "This asset in this chat" crowds the approval row: a short label with a tooltip, or a second line (from Desktop layout, 16).
  - Full auto is easy to miss on New chat with only a "Last used" tag (from Desktop layout, 16).
  - Wording for a chat that reaches all open vaults, including vaults opened later (from Desktop layout, 16).
  - After a rewind, a session opened in the hidden part stays live but its card is gone (from Desktop layout, 16).

#### Step 4. Trusted vaults and running from the tray

- **Delivers:** granting trust with the master password and a plain warning; the trust badge; one start-unlock prompt (one Touch ID for all that have it); window close and screen lock keep trusted vaults open; trust ends on sign-out, master password change, lost rights or 30 days unused; untrusted vaults keep today's lock rules. Running with no window: tray menu, start at login, desktop notifications and tray badge for approvals, quit that says what it stops. Web sessions in a hidden session host window; VNC moved to the main process with `rfb2`; agent RDP sessions sending frames to a later window. Team admins can allow or block agent trust.
- **Implements:** Trusted vault lifecycle; Trusted vault key storage; Sessions without a window; Windowless session spikes; Desktop chat-first layout (start unlock, trust dialog, tray); settled item 5 in the map (team vaults trusted only if a team admin allows it).
- **Main known risks:**
  - Hidden web sessions need a host window that always holds the views, plus the runtime `setBackgroundThrottling(false)` call. A view in no window cannot be screenshotted reliably, so `hideSession` and related code must hand views back to the host.
  - Windows, Linux and VNC login are untested.
  - `safeStorage` is readable by any same-user process on Windows, and unprotected on Linux with the `basic_text` fallback.
  - Team admin trust policy has no schema field.
  - Approval prompts auto-deny today when no window exists. `getAllWindows()[0]` in the chat path breaks with a second window.
  - The accepted risks of Trusted vault lifecycle (open after window close or screen lock, no walk-up guard, remote chats wait for an unlock after a restart).
- **Spikes or checks owed:** `rfb2` with a test login against macOS Screen Sharing (Apple security types) and Windows and Linux VNC servers; Windows occlusion, screen lock and the WebView2 helper under a hidden owner; Linux X11 and Wayland capture and tray; soaks of 30 minutes and 2 hours on a packaged, signed macOS build; whether the macOS run-as-Node gap opens the Keychain item; Windows Hello and TPM prompt behavior.
- **Tests:** start unlock, close to tray and each trust-ending trigger with a fake clock (30 days, sleep gaps); the runtime throttling call and a timeout on every capture; a separate Windows path, since the harness runs only on macOS or Linux. Live suite `trust`. Mutation scope: trusted vault unlock and every trust-ending trigger.
- **Still to design during build:**
  - The team admin policy for agent trust: its schema field and screens, and how much detail the team audit log records for agent actions (from Trusted vault lifecycle, 09; map "Not yet specified").
  - Windows and Linux specifics for the tray, start at login and key storage (map "Not yet specified").
  - Whether the window should show that trusted vaults stay open after window close and screen lock; today only the tray says "3 vaults open" (from Desktop layout, 16).

#### Step 5. Scheduled chats

- **Delivers:** time triggers (daily, weekly, monthly, every so many hours); each scheduled chat has its own approval mode; a run needing the user pauses, shows "needs you" and notifies; one late catch-up run, never a pile-up; creating or changing a schedule is an always-ask action; Scheduled in the chat list; paid gate (Pro and Team), runs stop when a plan ends and resume on renewal; no cap on scheduled chats.
- **Implements:** Scheduled chats; Desktop chat-first layout (Scheduled group).
- **Main known risks:** a restart while the user is away blocks runs until someone unlocks at the host; depends on running from the tray (step 4).
- **Spikes or checks owed:** none found beyond step 4's long soaks.
- **Tests:** the scheduler, catch-up (exactly one late run) and pause on "needs you", with a fake clock; server plan gate tests. Live suite `scheduled`. Mutation scope: the always-ask rule for creating or changing a schedule (approval rules); the scheduler itself is report-only.
- **Still to design during build:**
  - How the paid gate for scheduled chats is enforced: client check, server check, or both (from Scheduled chats, 15; map "Not yet specified").

#### Phone phase. Relay service, pairing, iOS Chats, push

- **Delivers:** a small end-to-end encrypted relay service on the same server as the rest of the backend; pairing by QR plus a short code confirmed on both sides, with fresh per-link keys, a handshake with forward secrecy and replay protection; the host's list of remotes with last used, removable from the host or any signed-in device; the iOS Chats layer (option B) behind Face ID or the phone passcode; three fixed push messages with press and hold fetching the real question; host states; the Chats section in Settings; iPad two columns. A desktop update for the host side ships with it. Pairings stop when a plan ends and work again on renewal.
- **Implements:** Phone to desktop relay; Relay speed spike; Pairing and phone identity; iOS Chats area; Test strategy (iOS part).
- **Main known risks:**
  - The relay is one more server piece to run and watch (accepted cost, Pairing and phone identity).
  - The existing per-user device keys must not be reused.
  - All relay numbers came from localhost. Real networks, a production-sized server and a lean relay RPC were not measured.
  - A Realtime subscription is not live right away, so re-reads must run after it is live.
  - Push on Appwrite 2.3.0 can only be a generic wake-up. The production Appwrite version is not verified.
  - The iOS app has no push, camera or QR code today.
  - The passcode accepted risk (iOS Chats area).
  - App Store rules on pointing Free users to purchases.
- **Spikes or checks owed:** the notification extension fetching from the host with the pairing keys (memory, time, key sharing); APNs sandbox pushes and iOS Realtime through background and foreground; a Noise-style handshake library; relay load at about 50 streams on a server sized like production; the production Appwrite version; a Muter run on ConduitSync and the app target.
- **Tests:** server unit tests for pairing rows, relay messages and the pairing plan gate; pairing, handshake and revocation; ConduitSync tests with Chats logic in packages; the Face ID and passcode gate. Live suite `pairing`. Mutation scope: pairing and its encryption (StrykerJS on the desktop side, Muter on iOS), the Face ID gate.
- **Still to design during build:**
  - How the relay service is deployed and monitored, and whether pairing records and presence still use Appwrite tables (from Pairing and phone identity, 13).
  - How the paid gate for pairing is enforced: client check, server check, or both (map "Not yet specified").
  - A desktop or phone notification answered on the other device goes stale; it must update or vanish (from Desktop layout, 16).
  - Clearing a phone notification the host already answered; until then it shows "Already answered" (from iOS Chats area, 17).
  - The notification extension's limits and how it gets the pairing keys (from iOS Chats area, 17).
  - SF Symbols for each icon, listed in the iOS NOTES.md (from iOS Chats area, 17).
  - Two accent colors between phone and desktop (from iOS Chats area, 17).
  - The crowded workspace tab strip (from iOS Chats area, 17).
  - Where "See plans" leads for Free users (from iOS Chats area, 17).
  - Full auto easy to miss on the phone's New chat (from iOS Chats area, 17).
  - "This asset in this chat" tight on iPad (from iOS Chats area, 17).
  - The screens not mocked: sidebar footer Chats icon, paused and archived chats, the sideways picture, swipe actions, changing mode or reach from the header chips (from iOS Chats area, 17).

### Sweep of open items from resolved tickets

**Derived.** Every item from the "Open details", "Carried to other tickets" and "Left for build-time design" lists. Each one is placed in one step above, or marked settled with where.

| From | Item | Where it lands |
|---|---|---|
| Trusted vault lifecycle (09) | Startup auto-unlock and MCP hold rule for external agents | Settled: External agents (14), hold removed |
| Trusted vault lifecycle (09) | Scheduled chat when its trusted vault is not yet unlocked | Settled: Scheduled chats (15), decision 3 |
| Trusted vault lifecycle (09) | "Host needs unlock" on the remote | Settled: Pairing (13) decision 9 and iOS Chats area (17) |
| Trusted vault lifecycle (09) | Trust badge and start-unlock prompt | Settled: Desktop layout (16), prototype page 6 |
| Trusted vault lifecycle (09) | Lock-rule changes as a build slice, and a test per trust-ending trigger | Settled: rules in 09, tests in 19, order in decision 4 (step 4) |
| Trusted vault lifecycle (09) | Team admin trust policy has no schema field | Step 4 |
| Multi-vault model (10) | Sessions record vault and entry | Settled: Chat data (12), sessions record vault, entry and owning chat; built in step 2 |
| Multi-vault model (10) | Every MCP tool names its vault | Step 2 (shape of the vault on tool calls) |
| Multi-vault model (10) | Sidebar design | Settled: Desktop layout (16) |
| Multi-vault model (10) | Single-vault refactor as an early phase | Settled: decision 4 (step 2) |
| Multi-vault model (10) | Team vault last-write-wins with agents writing | Settled: left as is (10); not raised in phasing. Listed as a step 2 risk |
| Approval rules (11) | Prompt design on desktop and remote | Settled: Desktop layout (16) and iOS Chats area (17) |
| Approval rules (11) | Pending approvals after an app quit or crash | Settled: Chat data (12), decision 8 |
| Approval rules (11) | Unattended runs | Settled: Scheduled chats (15) |
| Approval rules (11) | Tests | Settled: Test strategy (19) |
| Chat data (12) | Terminal fallback storage and rewind | Settled: decision 7 here |
| Chat data (12) | What a remote may see, including screenshots | Settled: Pairing (13) decision 2 and iOS Chats area (17) |
| Chat data (12) | Idle time, list grouping, pinning, archive, hidden branch | Settled: Desktop layout (16) |
| Chat data (12) | Tests | Settled: Test strategy (19) |
| Chat data (12) | Build order for storage, rewind and session ownership | Settled: decision 4 (step 3) |
| Chat data (12) | Saved screenshots can hold secrets | Step 3 |
| Pairing (13) | Where the relay runs | Settled: decision 9 here (same server) |
| Pairing (13) | Relay deploy and monitoring; pairing records and presence in Appwrite tables | Phone phase |
| Pairing (13) | Pairings when a paid plan lapses | Settled: decision 8 here |
| Pairing (13) | Push wording | Settled: iOS Chats area (17), decision 3 |
| Pairing (13) | Where Chats lives on iOS | Settled: iOS Chats area (17), decision 1 |
| Pairing (13) | Pairing tests | Settled: Test strategy (19) |
| External agents (14) | Identifying a program on each OS, updates and moves | Closed 2026-12-02: no identification, see the addendum in 14 |
| External agents (14) | Starting value of the single external agent mode | Settled: decision 9 here (Ask for changes) |
| External agents (14) | Terminal fallback storage and rewind | Settled: decision 7 here |
| External agents (14) | Desktop audit log | Settled that it exists: decision 9 here. Its contents and screen: step 1 |
| Scheduled chats (15) | Cap on scheduled chats or runs | Settled: decision 8 here (no cap) |
| Scheduled chats (15) | How the paid gate is enforced | Step 5 |
| Scheduled chats (15) | Scheduled chats in the list and tray | Settled: Desktop layout (16) |
| Scheduled chats (15) | Remote creating or editing schedules | Settled: Pairing (13), decision 5 |
| Scheduled chats (15) | Tests | Settled: Test strategy (19) |
| Desktop layout (16) | Vault panel name | Step 2 |
| Desktop layout (16) | "This asset in this chat" long button | Step 3 |
| Desktop layout (16) | Full auto easy to miss | Step 3 |
| Desktop layout (16) | "All open vaults" wording | Step 3 |
| Desktop layout (16) | Hidden session cards after rewind | Step 3 |
| Desktop layout (16) | No visible sign that trusted vaults stay open | Step 4 |
| Desktop layout (16) | What the phone sees of a terminal chat | Settled: iOS Chats area (17), decision 4 |
| Desktop layout (16) | Stale approval notifications | Phone phase |
| Desktop layout (16) | "Birchwood Clinic" cut short | Step 2 |
| iOS Chats area (17) | All nine "Left for build-time design" items | Phone phase |
| Secret references (20) | Same rule for external agents | Settled: External agents (14), item 5 |
| Secret references (20) | Off-asset prompt with no window and on the remote | Settled: Approval rules (11) decisions 3 and 5 |
| Secret references (20) | Output scrubbing stays an accident guard | Settled: fact recorded in 12 and 20; listed as a step 1 risk |
| Secret references (20) | Correct `docs/KNOWLEDGE_BASE.md` and `docs/FEATURES.md` | Step 1 |
| Secret references (20) | Tests first in line for mutation | Settled: Test strategy (19) |
| Codex sign-in route (21) | When the fallback is used | Settled: decision 7 here |
| Codex sign-in route (21) | Terminal chats lack approvals, transcripts and rewind | Settled: decision 7 here and Approval rules (11) decision 6 |

### Accepted risks, all tickets

Every accepted risk recorded across the tickets, one line each.

- Trusted vault lifecycle: with the window closed or the screen locked, trusted vaults stay open and agents keep working; the window reopens with no unlock.
- Trusted vault lifecycle: anyone at the unlocked computer can read every password in a trusted vault with no prompt.
- Trusted vault lifecycle: after a restart while the user is away, remote chats cannot use a trusted vault until someone unlocks it at the host.
- Approval rules: `website_execute_js` is a normal action, so a page script can read a secret just typed into that page.
- Approval rules: a new chat starts in the last used mode, including Full auto.
- External agents under the new trust model: after an automatic startup unlock, an allowed program can use the vault before the user is present. (Since the 2026-12-02 addendum in 14: any external agent, while the switch is on.)
- External agents under the new trust model (addendum 2026-12-02): while "Allow external agents" is on, any program running as the user can connect and act under the external agent approval mode; Conduit cannot tell programs apart, and the action log records only what each program says about itself.
- Codex sign-in route: the OpenAI and Anthropic sign-in policy risk of driving the user's own signed-in programs.
- Pairing and phone identity: one more server piece (the relay service) to run and watch (accepted as a cost).
- iOS Chats area: anyone who knows the phone's passcode can approve anything from the remote, including revealing a secret to an agent.
- Phasing and migration: the shipped app keeps the confirmed secret leak until the whole desktop rework ships; kept quiet because the repo is public.
