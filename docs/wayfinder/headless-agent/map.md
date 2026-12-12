# Conduit chat-first headless agent rework

Label: wayfinder:map

## Destination

A written product spec and phased build plan (with rough UI mockups) for reworking Conduit desktop into a chat-first agent app, and for an iOS Chats area that is a remote for a host desktop. Planning only, no production code.

## Notes

Spec and build plan: [chat-first-agent-rework.md](chat-first-agent-rework.md)

Build tickets: [build/README.md](build/README.md)

### Repos

- Desktop: this repo (`conduit-desktop`, branch `advenimus/headless-remote`).
- iOS: worktree `/Users/chris/orca/workspaces/conduit-iOS-private/ios-rdp-gateway`, remote `advenimus/conduit-iOS-private`. Its `main` is behind; the Appwrite migration is only on newer branches.

### Skills each session should use

- Grilling tickets: `mattpocock-skills:grilling` and `mattpocock-skills:domain-modeling`.
- Research tickets: `mattpocock-skills:research`.
- Prototype tickets: `mattpocock-skills:prototype` plus `frontend-design:frontend-design`.
- Build-phase test planning: `mattpocock-skills:tdd`.

### Standing preferences

- The orchestrating model delegates all work to Opus (design, writing, code) and Sonnet (search, research) agents and only judges.
- Talk to the user in plain, short, non-technical language. No em dashes.
- Keep plans private. This repo is open source: do not push planning branches or open public issues.
- No `GLOSSARY.md` or `docs/adr/` exists yet in either repo. Create them lazily, when a ticket first needs one.
- Glossary lives at docs/GLOSSARY.md (not the repo root). Use its terms in every ticket and in the spec.

### Tracker conventions

- Map: this file. Tickets: `issues/NN-<slug>.md`, numbered from `01`.
- Each ticket has a `Type:` line (`research` / `prototype` / `grilling` / `task`), a `Status:` line (`open` / `claimed` / `resolved`) and a `Blocked by:` line listing ticket numbers.
- Frontier: tickets that are `open`, whose blockers are all `resolved`. First by number wins.
- Claim: set `Status: claimed` and save before any work.
- Resolve: append the answer under `## Answer`, set `Status: resolved`, then add a one-line gist plus link under Decisions so far below.

### Settled while charting

Decided by the user in the charting interview. These are premises, not tickets.

1. Desktop becomes chat-first. The vault, asset tree and manual SSH/RDP/VNC/web sessions all stay.
2. New layout, same Conduit brand. Mockups before build.
3. Chats run in parallel, each with its own agent and sessions.
4. Agents open "trusted vaults" with no prompt. Trust is set per vault by the user. On the Mac, no prompt while logged in. A chat driven from the phone needs Face ID on the phone first. Revealing a password always asks.
   - Note: reconciled in "Trusted vault lifecycle" on 2026-12-02. The "no prompt at all" wording is replaced: a person unlocks each trusted vault once per app start, then agents use it with no prompts until the app quits. See the Decisions so far line for that ticket and its Answer.
   - Note: "iOS Chats area" changed the Face ID wording. When Face ID fails or is not set up, the phone's passcode works instead, for opening Chats and for always-ask approvals (accepted risk).
   - Note: "Phasing and migration" builds trusted vaults in step 4 of the desktop release, after the multi-vault app and native chats.
5. Team vaults can be trusted only if a team admin allows it. Agent actions go to the team audit log.
6. Approval mode per chat: ask for everything / auto-allow reads, ask for changes / full auto. Deleting entries and revealing passwords always ask.
   - Note: "Approval rules" named the modes Ask, Ask for changes and Full auto. "Secret references bypass reveal approval" and "Scheduled chats" added always-ask actions (typing a secret outside its own asset; creating or changing a scheduled chat).
7. The app becomes multi-vault: all open vaults show in one sidebar, shared by user and agents.
8. Agent sessions show as a live card in the chat that opens to a full tab for manual takeover. The session belongs to the chat.
9. Chat history lives on the desktop only. The remote (phone) views it live from the host.
10. Desktop keeps agents and sessions running from the tray with no window open (can start at login).
11. Phone reaches desktop through Conduit's backend, end-to-end encrypted, works from anywhere, needs a signed-in account.
   - Note: "Pairing and phone identity" chose a small relay service beside the backend for the live link. "Phasing and migration" runs it on the same server as the rest of the backend.
12. The iOS phase adds push notifications for agent replies and approval requests.
   - Note: "iOS Chats area" limits pushes to three fixed messages with no details. Press and hold fetches the real question from the host.
13. Mobile is designed now and built in a later phase.
14. Providers: Claude and Codex only. The chat UI is native to Conduit, powered underneath by each maker's agent SDK driving the user's own signed-in agent program (their own subscription, like T3 Code does), or by the user's own API key.
   - Note: "Codex integration path" drives Codex through `codex app-server`, not its SDK. "Phasing and migration" ships no provider program inside the app: Conduit uses the user's own install and states which versions it supports.
15. Pricing: desktop chats free on all plans. Phone pairing is a paid feature (Pro/Team). Scheduled chats are also a paid feature (Pro/Team).
16. Scheduled chats are in scope. External agents (Claude Code/Codex run outside Conduit) keep working through Conduit's MCP tools. Windows, Linux and macOS ship together.
17. Chat rewind: the user can rewind a chat to an earlier point. The user called this very important. Rewinding the conversation cannot undo actions already taken on servers or in vaults, so the design must say clearly what rewind does and does not restore.
18. Testing: the build plan must be test-first (use the mattpocock-skills:tdd skill during build) and must include mutation testing to prove the tests catch real faults.
19. Terminal fallback: the terminal-pane chat stays as a fallback for the native chat UI.
   - Note: "Phasing and migration" offers the fallback for Claude and Codex only and removes the six other CLI harnesses. Terminal chats are not saved by Conduit and cannot be rewound.

### Known facts

Found by code and doc survey on 2026-12-02. Later tickets can rely on them.

- Today's visible chat is a terminal pane running the CLI (`terminalMode` is hard-coded `true` in `src/stores/aiStore.ts`). A dormant structured path exists (`ClaudeCodeEngine` on `@anthropic-ai/claude-agent-sdk`, `CodexEngine` on `codex --app-server`, `EngineChatView`) with in-memory sessions only.
- Chat history is owned by the CLIs. The app stores no transcript.
- Only one vault (plus one team vault) can be active. No agent path can unlock a vault (`VAULT_LOCKED` dead end). Close-to-tray locks the vault and kills all sessions and agent terminals. An MCP hold blocks agents after auto-unlock until real user input.
- 75 MCP tools. The only per-call approval is the password reveal dialog, which needs the main window. Agent identity on the local socket is self-declared.
  - Note: "External agents" (addendum 2026-12-02) keeps it that way. A single "Allow external agents" switch, off by default, decides whether outside programs may connect at all; programs are not identified.
- SSH and RDP sessions run in the main process. VNC (noVNC) is bound to the renderer. Web sessions are WebContentsViews attached to the main window.
- Existing plumbing: device leases (`personal_vault_sessions`), Appwrite Realtime, X25519 keys in `user_public_keys` (one key per user copied to every device, not one per device, per the relay research), `device_auth_requests` approval flow.
- iOS: SwiftUI, iOS 17+, no TabView (custom workspace tab strip), whole shell gated behind an open vault, no push/APNs/entitlements, one Realtime subscription, no pairing/QR/camera code, no AI code.
- SDKs: the Claude Agent SDK and the Codex SDK both wrap a native CLI binary. The Claude SDK has a `canUseTool` approval callback, resume, and a `sessionStore` option. The Codex TS SDK has no approval callback; interactive approvals need the app-server JSON-RPC. Anthropic's docs say third parties may not offer claude.ai login unless approved, but do not prevent a user signing in to the unmodified Claude Code binary with their own subscription. OpenAI says app-server auth is not permitted for commercial or hosted services and points to "Sign in with ChatGPT".

Added from the research tickets on 2026-12-02:

- Codex must be driven through the app-server. The Codex SDK runs `codex exec`, which cancels every MCP tool approval.
- Both dormant engines (`ClaudeCodeEngine`, `CodexEngine`) need a rebuild, not reuse.
- The agent programs are large if bundled: about 400 MB unpacked per platform for Claude, about 378 MB for Codex (darwin-arm64 measured).
- In the Claude SDK, an app-owned `sessionStore` cannot be combined with file rewind.
- Rewind in both SDKs is done by forking at an earlier point (a message for Claude, a turn for Codex). It never undoes actions on servers or in vaults.
- Appwrite Realtime is one-way. Every relayed message is a row write through the `api` function, so agent output must be batched.
- The existing device keys must not be reused for phone pairing or the chat channel.
- On the Appwrite version in use (2.3.0), a push can only be a generic wake-up with no readable content.
- `safeStorage` data can be decrypted by any process of the same user on Windows, and on Linux it depends on the secret store (the `basic_text` fallback is unprotected).
- Recommended trust model: the vault stays unlocked in memory for the app run, one human unlock per app start.
- The main process keeps no audit log of agent tool calls. The only log is written by the MCP process, so a direct socket call leaves no trace.
- Approval prompts auto-deny today when no window exists.

Added from the Multi-vault model ticket on 2026-12-02:

- The device lease is one row per user, vault and device, so one device can hold several vaults. The server schema does not block it. The 5-device account cap counts devices, not vaults.
- The client assumes one vault: `AppState.vault` and `getActiveVault()` have about 110 call sites in 28 files plus about 100 direct uses. The sync slot allows exactly one personal vault, and personal and team vaults are mutually exclusive today.
- `closeAllSessions` is global, and sessions record no vault id, so a per-vault lock cannot find its own sessions.
- The lock reason is a single global value. The renderer vault store holds one vault. Idle lock and auto-unlock assume one vault.
- MCP tools take no vault parameter.
- Team vault sync is last-write-wins per entry with no field-level merge. Personal vaults use the field-level merge engine.
- A soft lock (another device took the vault) clears the key but leaves sessions running. A manual lock closes all sessions.
- Not verified: iOS behavior with several vaults, and the server heartbeat and release paths for a device holding several vaults.

Added from the spike tickets on 2026-12-02:

- Hidden web sessions need a hidden host window that always holds the views, plus the runtime `setBackgroundThrottling(false)` call. Screenshots of a view not in a window hang after the first one.
- Windows, Linux and VNC login remain untested.
- Through the `api` function, a single stream at 5 writes per second failed, and many streams failed at 25 calls per second in total on localhost, while 1 to 2 writes per second per stream passed.
- Reconnect with re-read by sequence number lost nothing.
- Direct row writes are capped at 120 per minute per user.
- A lean relay RPC was not tested.
- The live chat link uses a small relay service, not row writes (ticket 13, after the speed spike).

## Decisions so far

<!-- one line per resolved ticket: [title](issues/NN-slug.md): one-line gist -->

- [Subscription login rules](issues/01-subscription-login-rules.md): Claude on the user's own unmodified binary is medium risk and workable with conditions; Codex plan login via app-server is barred for commercial apps, so API keys first; ask both in writing.
- [Claude Agent SDK fit](issues/02-claude-agent-sdk-fit.md): the SDK fits approvals, resume and fork-based rewind; no `sessionStore` if file rewind is wanted; engine needs a rebuild; reads the login rules as a gray area, API keys first.
- [Codex integration path](issues/03-codex-integration-path.md): use the app-server, not the SDK; bundle a pinned Codex with a user-install option; Conduit owns the transcript; rewind with `thread/fork`.
- [Sessions without a window](issues/04-sessions-without-a-window.md): VNC moves to the main process with `rfb2`; web views live in a hidden session host window; no offscreen rendering; spikes needed per OS.
- [Phone to desktop relay](issues/05-phone-to-desktop-relay.md): rows plus Realtime with batched output for v1, a small WebSocket relay as fallback; new per-device keys and QR pairing; generic push only.
- [Trusted vault key storage](issues/06-trusted-vault-key-storage.md): keep a trusted vault unlocked in memory, one human unlock per app start; nothing new on disk; secret refs that skip the reveal prompt are the biggest risk.
- [Chat app patterns](issues/07-chat-app-patterns.md): copy a separate "needs you" view, inline approval cards, strict defaults, a clear rewind menu and phone-as-remote; no product documents session take-over.
- [Codex sign-in route](issues/21-codex-sign-in-route.md): replicate T3 Code and Orca for Claude and Codex: native chat UI over the user's own signed-in agent program, no provider login in Conduit, risk accepted; terminal fallback kept.
- [Domain language](issues/08-domain-language.md): fixed terms for entry, asset, session, chat, agent, external agent, provider, trusted vault, host/remote/pairing, approval modes, scheduled chat and run, session card and take over, and rewind; see docs/GLOSSARY.md.
- [Secret references bypass reveal approval](issues/20-secret-references-bypass-reveal-approval.md): a secret is typed with no prompt only into its own asset (or one set to use that credential, or a web page matching the saved site); anywhere else is an always-ask action in every mode; fixed in phase one, kept quiet until shipped.
  - Note: "Phasing and migration" builds the fix first (step 1), but it ships inside the one big desktop release, not on its own earlier (accepted risk: the shipped app keeps the leak until then).
- [Multi-vault model](issues/10-multi-vault-model.md): one collapsible sidebar section per vault with lock icon and trust badge, locked ones greyed with an unlock button, one search across open vaults; no open-vault limit; locking a vault in use warns, closes its sessions and pauses its chats; agent writes name their vault; Free keeps one device per vault, Pro and Team no limit.
- [Trusted vault lifecycle](issues/09-trusted-vault-lifecycle.md): one unlock per app start (one prompt, one Touch ID for all); trust granted with the master password and a plain warning; window close and screen lock keep everything open with no walk-up guard (accepted risk); trust ends on sign-out, master password change, lost rights, or 30 days unused; untrusted vaults keep today's lock rules.
- [Chat data and session ownership](issues/12-chat-data-and-session-ownership.md): chats saved encrypted on the host with a key in the system store, secrets scrubbed, screenshots kept 30 days; kept until deleted or archived; rewind in place with a hidden branch and a list of what cannot be undone; sessions close on archive, delete or idle, one chat per session; chats reach all open vaults unless limited; provider fixed per chat; after a crash chats show paused and the user presses continue.
- [Approval rules](issues/11-approval-rules.md): all 75 tools sorted into Look 30, Act 43 and Always-ask 2 (`credential_delete`, `secret_reveal`); Ask mode asks for everything, Ask for changes frees Look, Full auto frees Look and Act; `website_execute_js` is a normal action (accepted risk); prompts offer Once, This asset in this chat or Deny; no timeouts, first answer wins, Face ID on the phone for always-ask; terminal-fallback chats treated as external agents.
- [External agents under the new trust model](issues/14-outside-agents-under-the-new-trust-model.md): one "Allow external agents" switch, off by default; while off nothing outside Conduit can connect, while on any program running as the user can, with no per-program approval or identification (addendum 2026-12-02, replacing approval of each program once); external agents use any open vault under the approval rules; one approval mode for all of them, starting at Ask for changes; startup hold removed; accepted risks: after an automatic unlock an external agent can use the vault before the user is present, and with the switch on Conduit cannot tell programs apart, so the action log records only what each program says about itself.
- [Scheduled chats](issues/15-scheduled-chats.md): time triggers only; each scheduled chat has its own approval mode; a run needing the user's OK pauses, shows "needs you" and notifies, never timing out; a missed run starts once, late, when the host is awake and the vault open; the user creates schedules, and creating or changing one is always-ask.
- [Test strategy](issues/19-test-strategy.md): test-first every phase with the tdd skill (each phase lists its tests before code); mutation testing with StrykerJS (desktop) and Muter (iOS), an 80 percent mark on security parts and report-only elsewhere; scripted provider stand-ins day to day, real providers before each release; one new live suite per area; defaults chosen for the user, change any time.
- [Desktop chat-first layout](issues/16-desktop-chat-first-layout.md): layout 1A (chats left, chat middle, vaults right, one rail when narrow); one tab strip with the chat first; normal approvals answerable from "Needs you" and notifications, always-ask opens the chat; agent sessions close after 30 minutes idle; rewind gets an optional close-sessions box and keeps every hidden part; "Start a chat about this asset" and "Trust this vault" added; build-time design list kept.
- [Windowless session spikes](issues/23-windowless-session-spikes.md): macOS only; web sessions need a hidden host window that always holds the views plus the runtime `setBackgroundThrottling(false)` call, and a view in no window cannot be screenshotted reliably; `sendInputEvent` works with no focus; Windows, Linux and VNC login untested.
- [Relay speed spike](issues/24-relay-speed-spike.md): rows plus Realtime delivery is fast, but writes through the `api` function failed under load; plan the small WebSocket relay for live chunks and keep rows for low-rate durable messages; a lean relay RPC was not tested.
- [Pairing and phone identity](issues/13-pairing-and-phone-identity.md): QR plus matching short code with fresh per-link keys, same account on both; the remote can chat, start chats, approve, rewind and see pictures but never see passwords or take over; Face ID on opening Chats after a minute away and on each always-ask; removable from host or any signed-in device; a small encrypted relay service carries the live link; host offline shows only name and last seen.
- [iOS Chats area](issues/17-ios-chats-area.md): option B, Chats full screen over the app from a vault picker row and a tab strip button, vault shell unchanged; phone passcode works for everything when Face ID fails, including always-ask (accepted risk); three fixed push messages, press and hold fetches the real question; one host skips the host list, codes confirmed on both sides, terminal chats greyed, pictures not saved, iPad two columns.
- [Phasing and migration](issues/18-phasing-and-migration.md): one big desktop release with no betas, then the phone; build order secret rule and external agent approval, multi-vault and layout, native chats, trusted vaults and tray, scheduled chats; leak fix ships inside it (accepted risk); six other harnesses removed; user's own Claude Code or Codex, nothing bundled; plan lapse keeps but stops pairings and schedules; external agents start in Ask for changes; relay on the same server.

## Not yet specified

Everything else listed here before is now covered by resolved tickets. Build-time design items live in the "Still to design during build" lists of each build step in [Phasing and migration](issues/18-phasing-and-migration.md).

- Still foggy: whether the provider route holds. Provider programs change almost daily, and Ask Anthropic and OpenAI in writing (22) is open and optional. A policy change or a breaking update could force design changes late, and no ticket can settle that now.
- Still foggy: Windows and Linux behavior. Hidden web sessions, VNC login, tray, start at login and key storage were tested only on macOS or not at all. The spikes owed in step 4 of Phasing and migration could change that step's design.
- Sealed records: every vault record in personal vault files and team rows stored as one sealed blob per record with the vault key; only ids, folder and parent ids, version, timestamps and type stay readable for sync and server rules; dual-read rollout, write switch when all devices on the account or team are new enough, then a migration and server column clearing.

## Out of scope

- Grok: no agent SDK and only a beta CLI; the user dropped it for now.
- Android: there is no Android app.
- Cloud sync of chat history: the user chose desktop-only storage.
- A separate always-on background service: the user chose the tray.
- A direct same-network phone link: the user chose the backend relay.
- Event triggers for scheduled chats (for example an asset going offline): the user chose time triggers only for now.
