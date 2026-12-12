# Build tickets: chat-first agent rework

Private plan. Do not push, publish or open issues from this folder. The repo is public, and this plan describes an unfixed secret leak.

128 tickets in seven phases, built from the approved breakdown of 2026-12-02 and the [spec](../chat-first-agent-rework.md). Updated the same day for the owner's switch decision: one "Allow external agents" setting, off by default, replaces approving each program (see the addendum in [External agents](../issues/14-outside-agents-under-the-new-trust-model.md)). The identification spike and the Windows and Linux identification ticket were removed and later tickets renumbered. Terms follow the [glossary](../../../GLOSSARY.md). The memory phase (106 to 117) was added on 2026-12-12 from the owner's memory decisions in the spec's Part 3.

## How to read the tickets

- One ticket per file in `issues/`, numbered in dependency order: a ticket only waits on lower numbers.
- **Blocked by** lists the tickets that must be done first. "None" means it can start now.
- **Status** is one of: `ready-for-agent` (not started; nothing in the way but its blockers); `done (built and tested)`; `done; owner or hardware step left: <step>`; `built; gap being closed (<date>)`; or a note that the ticket is built on its own branch. It was set from the audit of 2026-12-09. See "Where the build stands" below.
- **Type** is AFK (an agent can do it alone) or HITL (a human or hardware is needed; the brackets say what).
- Acceptance criteria list the tests first, then the behaviours, then the mutation mark if any, and always end with: merged to the private integration branch, tests green, type check and build pass.
- Spike and check tickets list questions to answer instead of tests. Their findings are written up and linked from the tickets they gate.

Test layers named in the criteria:

| Name in a ticket | Meaning |
|---|---|
| Unit | Vitest in the desktop repo, written test-first with the `mattpocock-skills:tdd` skill |
| Unit (fake clock) | Unit tests that move time by hand |
| Characterisation | Unit tests that pin today's behaviour before a refactor |
| MCP | Tests in the MCP package |
| Server | Backend unit tests (`npm run test:server`) |
| Integration (provider stand-ins) | Tests against recorded Claude and Codex streams replayed by a fake program |
| Live suite `name` | A live verify suite against the real app and local Appwrite |
| Windows test path | A written check run on a real Windows machine, since the live harness does not run there |
| iOS package tests | Swift package tests in the iOS repo |
| Check, Soak, Load, Real-provider suite, Mutation | Hands-on runs in setup and final check tickets |

**Mutation mark.** A ticket that touches a security part has a criterion that the mutation run on those parts reaches 80 percent, with every surviving mutant killed by a new test or noted harmless with a reason. StrykerJS on the desktop, Muter on iOS. The draft called these [M80].

## Phases

| Phase | Tickets | Count |
|---|---|---|
| Phase 1: Secret rule fix and external agent approval | 001 to 010, with 006a and 006b | 12 |
| Phase 2: Multi-vault app and the new layout | 011 to 028, with 015a, 015b and 027a | 21 |
| Phase 3: Native Claude and Codex chats | 029 to 055, with 030a, 036a and 043a | 30 |
| Phase 4: Trusted vaults and running from the tray | 056 to 076 and 102 to 105, with 065a | 26 |
| Phase 5: Scheduled chats | 077 to 082 | 6 |
| Phone phase: Relay service, pairing, iOS Chats, push | 083 to 101, with 088b and 094a | 21 |
| Memory phase: Memory in every chat | 106 to 117 | 12 |
| Total | | 128 |

## Where the build stands (2026-12-09)

Every ticket from 001 to 105 is built and merged on the private integration branch. The memory tickets (106 to 117) were added on 2026-12-12 and are `ready-for-agent`. A fresh audit of the code, tests and findings on 2026-12-09 gave this count for 001 to 105:

| Status | Tickets |
|---|---|
| done (built and tested) | 97 |
| done; owner or hardware step left | 19 |

**Gaps closed on 2026-12-09:** 024, 028, 029, 043a, 054, 067 (the agent web session scenario; no live scenario is pending now), 071 (merged; the window no longer holds the VNC password) and 095 (a test that session pictures cannot leave the app).

**Waits on the owner or on hardware:** 007, 036a, 057, 058, 059, 060, 061, 071 (the macOS Screen Sharing and Windows VNC check, before the beta), 074, 075, 076, 082, 084, 093, 094a, 097, 098, 101 and 104. The step for each is in its status in the table. The owner's steps, in order, are in [RELEASE_STEPS.md](RELEASE_STEPS.md). What is still to run on the Mac, the simulators, a real iPad or iPhone, and Windows and Linux machines is in [TESTING.md](TESTING.md).

**How to read the ticked boxes:**

- A box is ticked when the audit found the code and a passing test or a recorded run for it. Test-first boxes are ticked on the builders' record; the audit checked that each test exists and passes, not the order the commits were made in.
- A box stays open when it is a live or hardware run that never happened, or a record that was never written. Each open box is a real item.
- 001, 006 and 011 keep open boxes for a record or a demonstration that was not written down at the time. No code is missing.

## Every ticket

| # | Title | Phase | Type | Status | Blocked by |
|---|---|---|---|---|---|
| [001](issues/001-set-up-desktop-mutation-testing.md) | Set up desktop mutation testing | 1 | HITL | done (built and tested) | None |
| [002](issues/002-prefactor-every-session-records-where-it-came-from.md) | Prefactor: every session records where it came from | 1 | AFK | done (built and tested) | None |
| [003](issues/003-prefactor-one-tool-class-map.md) | Prefactor: one tool class map | 1 | AFK | done (built and tested) | 001 |
| [004](issues/004-prefactor-one-approval-queue-with-no-timeout.md) | Prefactor: one approval queue with no timeout | 1 | AFK | done (built and tested) | 001 |
| [005](issues/005-live-suite-skeletons-approvals-and-external-agents.md) | Live suite skeletons: approvals and external-agents | 1 | AFK | done (built and tested) | None |
| [006](issues/006-secret-typing-rule-the-leak-fix.md) | Secret typing rule (the leak fix) | 1 | AFK | done (built and tested) | 001, 002, 004, 005 |
| [006a](issues/006a-notes-are-masked-in-the-main-process.md) | Notes are masked in the main process | 1 | AFK | done (built and tested) | 006 |
| [006b](issues/006b-agent-tabs-fill-a-login-only-on-the-saved-site.md) | Agent tabs fill a login only on the saved site | 1 | AFK | done (built and tested) | 006 |
| [007](issues/007-the-allow-external-agents-switch.md) | The "Allow external agents" switch | 1 | AFK | done; owner or hardware step left: Windows named-pipe check, run under 075 | 004, 005 |
| [008](issues/008-external-agent-approval-mode-and-tool-classes.md) | External agent approval mode and tool classes | 1 | AFK | done (built and tested) | 003, 004, 007 |
| [009](issues/009-remove-the-startup-hold-after-automatic-unlock.md) | Remove the startup hold after automatic unlock | 1 | AFK | done (built and tested) | 008 |
| [010](issues/010-desktop-action-log.md) | Desktop action log | 1 | AFK | done (built and tested) | 002, 008 |
| [011](issues/011-characterisation-tests-for-today-s-single-vault-behaviour.md) | Characterisation tests for today's single-vault behaviour | 2 | AFK | done (built and tested) | None |
| [012](issues/012-spike-server-heartbeat-and-release-with-several-vaults-on-on.md) | Spike: server heartbeat and release with several vaults on one device | 2 | AFK | done (built and tested) | None |
| [013](issues/013-expand-a-set-of-open-vaults-beside-the-single-vault.md) | Expand: a set of open vaults beside the single vault | 2 | AFK | done (built and tested) | 011 |
| [014](issues/014-expand-the-renderer-vault-store-holds-several-open-vaults.md) | Expand: the renderer vault store holds several open vaults | 2 | AFK | done (built and tested) | 013 |
| [015](issues/015-migrate-locking-works-per-vault.md) | Migrate: locking works per vault | 2 | AFK | done (built and tested) | 002, 013 |
| [015a](issues/015a-signing-out-locks-every-open-vault.md) | Signing out locks every open vault | 2 | AFK | done (built and tested) | 015, 016 |
| [015b](issues/015b-an-ended-login-locks-every-open-vault.md) | An ended login locks every open vault | 2 | AFK | done (built and tested) | 015a |
| [016](issues/016-migrate-open-several-vaults-at-once-sync-slot-and-leases.md) | Migrate: open several vaults at once (sync slot and leases) | 2 | AFK | done (built and tested) | 012, 013, 015 |
| [017](issues/017-migrate-startup-vault-automatic-unlock-and-touch-id-per-vaul.md) | Migrate: startup vault, automatic unlock and Touch ID per vault | 2 | AFK | done (built and tested) | 016 |
| [018](issues/018-migrate-backups-per-vault.md) | Migrate: backups per vault | 2 | AFK | done (built and tested) | 016 |
| [019](issues/019-migrate-mcp-entry-and-credential-tools-name-their-vault.md) | Migrate: MCP entry and credential tools name their vault | 2 | AFK | done (built and tested) | 006, 013 |
| [020](issues/020-migrate-mcp-document-and-knowledge-base-tools-name-their-vau.md) | Migrate: MCP document and knowledge base tools name their vault | 2 | AFK | done (built and tested) | 019 |
| [021](issues/021-migrate-mcp-session-tools-name-their-vault.md) | Migrate: MCP session tools name their vault | 2 | AFK | done (built and tested) | 019 |
| [022](issues/022-migrate-in-app-screens-act-on-a-named-vault.md) | Migrate: in-app screens act on a named vault | 2 | AFK | done (built and tested) | 014 |
| [023](issues/023-migrate-manual-sessions-record-their-vault.md) | Migrate: manual sessions record their vault | 2 | AFK | done (built and tested) | 002, 014 |
| [024](issues/024-contract-remove-the-single-active-vault.md) | Contract: remove the single active vault | 2 | AFK | done (built and tested) | 015, 016, 017, 018, 019, 020, 021, 022, 023 |
| [025](issues/025-new-shell-layout.md) | New shell layout | 2 | AFK | done (built and tested) | None |
| [026](issues/026-vault-panel.md) | Vault panel | 2 | AFK | done (built and tested) | 014, 016, 025 |
| [027](issues/027-tab-strip-and-open-sessions-list.md) | Tab strip and "Open sessions" list | 2 | AFK | done (built and tested) | 023, 025 |
| [027a](issues/027a-ended-sessions-leave-the-open-sessions-list.md) | Ended sessions leave the Open sessions list | 2 | AFK | done (built and tested) | 027 |
| [028](issues/028-check-the-ios-app-against-an-account-whose-desktop-has-sever.md) | Check: the iOS app against an account whose desktop has several vaults open | 2 | HITL | done (built and tested) | 016 |
| [029](issues/029-remove-the-six-other-terminal-agents.md) | Remove the six other terminal agents | 3 | AFK | done (built and tested) | None |
| [030](issues/030-prefactor-move-every-stored-secret-caller-to-the-async-os-se.md) | Prefactor: move every stored-secret caller to the async OS secure-store API | 3 | AFK | done (built and tested) | None |
| [030a](issues/030a-saved-unlock-store-meets-the-mutation-mark.md) | The saved unlock store meets the mutation mark | 3 | AFK | done (built and tested) | 030 |
| [031](issues/031-spike-claude-provider-checks.md) | Spike: Claude provider checks | 3 | HITL | done (built and tested) | None |
| [032](issues/032-spike-codex-provider-checks.md) | Spike: Codex provider checks | 3 | HITL | done (built and tested) | None |
| [033](issues/033-provider-stand-ins.md) | Provider stand-ins | 3 | HITL | done (built and tested) | 031, 032 |
| [034](issues/034-live-suite-skeleton-chats.md) | Live suite skeleton: chats | 3 | AFK | done (built and tested) | 025, 033 |
| [035](issues/035-claude-install-check-and-sign-in-method.md) | Claude install check and sign-in method | 3 | AFK | done (built and tested) | 025, 033 |
| [036](issues/036-tracer-a-claude-chat-streams-a-reply.md) | Tracer: a Claude chat streams a reply | 3 | AFK | done (built and tested) | 034, 035 |
| [036a](issues/036a-chats-start-their-tool-server-without-node.md) | Chats start their tool server without Node.js | 3 | AFK | done; owner or hardware step left: Windows and Linux packaged build runs | 036, 044 |
| [037](issues/037-every-claude-tool-call-asks-the-user.md) | Every Claude tool call asks the user | 3 | AFK | done (built and tested) | 003, 004, 036 |
| [038](issues/038-approval-modes-and-approval-cards.md) | Approval modes and approval cards | 3 | AFK | done (built and tested) | 021, 037 |
| [039](issues/039-needs-you-view-and-in-app-notices.md) | "Needs you" view and in-app notices | 3 | AFK | done (built and tested) | 038 |
| [040](issues/040-chats-saved-encrypted-on-the-host.md) | Chats saved encrypted on the host | 3 | AFK | done (built and tested) | 030, 036 |
| [041](issues/041-screenshots-in-saved-chats-and-the-30-day-drop.md) | Screenshots in saved chats and the 30-day drop | 3 | AFK | done (built and tested) | 040 |
| [042](issues/042-chat-list.md) | Chat list | 3 | AFK | done (built and tested) | 040 |
| [043](issues/043-restart-recovery.md) | Restart recovery | 3 | AFK | done (built and tested) | 038, 040 |
| [043a](issues/043a-cut-off-tool-calls-stop-spinning.md) | Cut-off tool calls stop spinning | 3 | AFK | done (built and tested) | 043 |
| [044](issues/044-codex-chats-stream-a-reply.md) | Codex chats stream a reply | 3 | AFK | done (built and tested) | 033, 034, 035 |
| [045](issues/045-codex-approvals.md) | Codex approvals | 3 | AFK | done (built and tested) | 038, 044 |
| [046](issues/046-codex-chats-saved-and-resumed.md) | Codex chats saved and resumed | 3 | AFK | done (built and tested) | 040, 044 |
| [047](issues/047-rewind-for-claude-chats.md) | Rewind for Claude chats | 3 | AFK | done (built and tested) | 040 |
| [048](issues/048-rewind-for-codex-chats.md) | Rewind for Codex chats | 3 | AFK | done (built and tested) | 046, 047 |
| [049](issues/049-session-cards-take-over-hand-back.md) | Session cards, Take over, Hand back | 3 | AFK | done (built and tested) | 027, 036 |
| [050](issues/050-sessions-belong-to-one-chat.md) | Sessions belong to one chat | 3 | AFK | done (built and tested) | 042, 049 |
| [051](issues/051-vault-reach-per-chat.md) | Vault reach per chat | 3 | AFK | done (built and tested) | 026, 036 |
| [052](issues/052-locking-a-vault-that-chats-are-using.md) | Locking a vault that chats are using | 3 | AFK | done (built and tested) | 015, 016, 043 |
| [053](issues/053-terminal-chats.md) | Terminal chats | 3 | AFK | done (built and tested) | 007, 008, 036 |
| [054](issues/054-provider-and-model-per-chat-start-a-chat-about-this-asset.md) | Provider and model per chat; "Start a chat about this asset" | 3 | AFK | done (built and tested) | 027, 044 |
| [055](issues/055-use-your-own-api-key.md) | Use your own API key | 3 | AFK | done (built and tested) | 035, 044 |
| [056](issues/056-prefactor-one-main-window-reference.md) | Prefactor: one main window reference | 4 | AFK | done (built and tested) | None |
| [057](issues/057-spike-windows-without-a-window.md) | Spike: Windows without a window | 4 | HITL | done; owner or hardware step left: Windows machine checklist | None |
| [058](issues/058-spike-linux-without-a-window.md) | Spike: Linux without a window | 4 | HITL | done; owner or hardware step left: Linux machine checklist | None |
| [059](issues/059-spike-vnc-in-the-main-process.md) | Spike: VNC in the main process | 4 | HITL | done; owner or hardware step left: VNC login on macOS Screen Sharing and Windows | None |
| [060](issues/060-spike-windows-hello-and-tpm-prompts.md) | Spike: Windows Hello and TPM prompts | 4 | HITL | done; owner or hardware step left: Windows Hello check on a Windows machine | None |
| [061](issues/061-check-macos-keychain-gap-and-team-vaults-on-window-close.md) | Check: macOS Keychain gap and team vaults on window close | 4 | HITL | done; owner or hardware step left: signed-build Keychain check | None |
| [062](issues/062-live-suite-skeleton-trust.md) | Live suite skeleton: trust | 4 | AFK | done (built and tested) | None |
| [063](issues/063-grant-and-remove-trust.md) | Grant and remove trust | 4 | AFK | done (built and tested) | 026, 052, 062 |
| [064](issues/064-start-unlock-macos.md) | Start unlock (macOS) | 4 | AFK | done (built and tested) | 063 |
| [065](issues/065-trust-ending-triggers.md) | Trust-ending triggers | 4 | AFK | done (built and tested) | 063 |
| [065a](issues/065a-leaving-a-team-ends-trust.md) | Leaving a team ends trust | 4 | AFK | done (built and tested) | 065, 073 |
| [066](issues/066-trusted-vaults-stay-open-on-window-close-and-screen-lock.md) | Trusted vaults stay open on window close and screen lock | 4 | AFK | done (built and tested) | 015, 056, 061, 063 |
| [067](issues/067-web-sessions-in-a-hidden-session-host-window-macos.md) | Web sessions in a hidden session host window (macOS) | 4 | AFK | done (built and tested) | 056 |
| [068](issues/068-agent-rdp-sessions-attach-to-a-window-opened-later.md) | Agent RDP sessions attach to a window opened later | 4 | AFK | done (built and tested) | 056 |
| [069](issues/069-vnc-connects-and-logs-in-from-the-main-process.md) | VNC connects and logs in from the main process | 4 | AFK | done (built and tested) | 059 |
| [070](issues/070-agent-vnc-tools-work-with-no-view.md) | Agent VNC tools work with no view | 4 | AFK | done (built and tested) | 069 |
| [071](issues/071-vnc-view-as-a-frame-viewer.md) | VNC view as a frame viewer | 4 | AFK | done; owner or hardware step left: macOS Screen Sharing and Windows VNC check before the beta | 069 |
| [072](issues/072-running-from-the-tray-macos.md) | Running from the tray (macOS) | 4 | AFK | done (built and tested) | 039, 066 |
| [073](issues/073-team-admin-control-of-agent-trust.md) | Team admin control of agent trust | 4 | AFK | done (built and tested) | 063 |
| [074](issues/074-windows-hello-start-unlock.md) | Windows Hello start unlock | 4 | HITL | done; owner or hardware step left: Windows Hello start unlock on a Windows machine | 060, 064 |
| [075](issues/075-windows-and-linux-running-without-a-window.md) | Windows and Linux running without a window | 4 | HITL | done; owner or hardware step left: Windows and Linux machine checklists | 007, 057, 058, 067, 072 |
| [076](issues/076-soaks-of-30-minutes-and-2-hours-on-a-packaged-signed-macos-b.md) | Soaks of 30 minutes and 2 hours on a packaged, signed macOS build | 4 | HITL | done; owner or hardware step left: RDP soak, screen lock, sleep and wake check | 067, 068, 070, 071, 072 |
| [077](issues/077-live-suite-skeleton-scheduled.md) | Live suite skeleton: scheduled | 5 | AFK | done (built and tested) | 034 |
| [078](issues/078-scheduled-chats-on-a-timer.md) | Scheduled chats on a timer | 5 | AFK | done (built and tested) | 042, 072, 077 |
| [079](issues/079-missed-runs-catch-up-once.md) | Missed runs catch up once | 5 | AFK | done (built and tested) | 064, 078 |
| [080](issues/080-creating-or-changing-a-schedule-is-always-ask.md) | Creating or changing a schedule is always-ask | 5 | AFK | done (built and tested) | 038, 078 |
| [081](issues/081-paid-plan-gate-for-scheduled-chats.md) | Paid plan gate for scheduled chats | 5 | AFK | done (built and tested) | 078 |
| [082](issues/082-desktop-final-integration-check.md) | Desktop final integration check | 5 | HITL | done; owner or hardware step left: second full live run, two real Codex runs | 009, 010, 024, 028, 029, 041, 045, 048, 050, 051, 053, 054, 055, 065, 073, 074, 075, 076, 079, 080, 081 |
| [083](issues/083-set-up-ios-mutation-testing.md) | Set up iOS mutation testing | Phone | HITL | done (built and tested) | None |
| [084](issues/084-spike-lean-relay-check.md) | Spike: lean relay check | Phone | HITL | done; owner or hardware step left: relay run on a production-sized server | None |
| [085](issues/085-spike-noise-style-handshake-library-for-node-and-swift.md) | Spike: Noise-style handshake library for Node and Swift | Phone | AFK | done (built and tested) | None |
| [086](issues/086-spike-push-on-ios.md) | Spike: push on iOS | Phone | HITL | done (built and tested) | None |
| [087](issues/087-live-suite-skeleton-pairing.md) | Live suite skeleton: pairing | Phone | AFK | done (built and tested) | None |
| [088](issues/088-relay-service.md) | Relay service | Phone | AFK | done (built and tested) | 084 |
| [088b](issues/088b-a-new-pairing-link-is-refused-for-a-few-seconds.md) | A new pairing link is refused for a few seconds | Phone | AFK | done (built and tested) | 088, 091 |
| [089](issues/089-pair-a-remote-from-the-host.md) | Pair a remote from the host | Phone | AFK | done (built and tested) | 085, 087, 088 |
| [090](issues/090-pair-from-the-phone.md) | Pair from the phone | Phone | HITL | done (built and tested) | 083, 089 |
| [091](issues/091-list-and-remove-remotes.md) | List and remove remotes | Phone | AFK | done (built and tested) | 090 |
| [092](issues/092-host-side-of-the-remote-chat-link.md) | Host side of the remote chat link | Phone | AFK | done (built and tested) | 089 |
| [093](issues/093-ios-chats-area-behind-face-id-or-passcode.md) | iOS Chats area behind Face ID or passcode | Phone | AFK | done; owner or hardware step left: Face ID check on a real iPhone | 083, 090, 092 |
| [094](issues/094-approve-from-the-phone.md) | Approve from the phone | Phone | AFK | done (built and tested) | 093 |
| [095](issues/095-rewind-and-session-pictures-on-the-phone.md) | Rewind and session pictures on the phone | Phone | AFK | done (built and tested) | 093 |
| [096](issues/096-host-states-and-several-hosts-on-the-phone.md) | Host states and several hosts on the phone | Phone | AFK | done (built and tested) | 093 |
| [097](issues/097-push-with-press-and-hold.md) | Push with press and hold | Phone | HITL | done; owner or hardware step left: production push setup and TestFlight check | 086, 094 |
| [098](issues/098-paid-gate-for-pairing-and-the-free-plan-sheet.md) | Paid gate for pairing and the Free plan sheet | Phone | HITL | done; owner or hardware step left: App Store wording check | 089, 093 |
| [099](issues/099-scheduled-chats-on-the-phone.md) | Scheduled chats on the phone | Phone | AFK | done (built and tested) | 078, 093 |
| [100](issues/100-ipad-two-columns-and-the-chats-section-in-settings.md) | iPad two columns and the Chats section in Settings | Phone | AFK | done (built and tested) | 093 |
| [101](issues/101-phone-phase-final-integration-check.md) | Phone phase final integration check | Phone | HITL | done; owner or hardware step left: production-sized relay run, TestFlight check, go-ahead to publish | 091, 095, 096, 097, 098, 099, 100 |
| [102](issues/102-agent-helper-as-its-own-signed-program.md) | The app cannot run as plain Node; the agent helper is its own signed program | 4 | AFK | done (built and tested) | None |
| [103](issues/103-ssh-and-rdp-passwords-stay-in-the-main-process.md) | SSH and RDP passwords stay in the main process | 4 | AFK | done (built and tested) | None |
| [104](issues/104-linux-with-no-key-store-stores-nothing-unencrypted.md) | Linux with no key store stores nothing unencrypted | 4 | AFK | done; owner or hardware step left: Linux VM check with the beta | None |
| [105](issues/105-saved-secrets-are-write-only-in-the-window.md) | Saved secrets are write-only in the window | 4 | AFK | done (built and tested) | 103 |
| [094a](issues/094a-always-ask-answers-are-signed-by-a-face-id-key.md) | Always-ask answers from the phone are signed by a Face ID key | Phone | AFK | done; owner or hardware step left: Face ID key check on a real iPhone | 090, 093, 094 |
| [106](issues/106-save-and-load-a-memory-in-one-vault.md) | Save and load a memory in one vault | Memory | AFK | built on its own branch (`build/mem-106`) | None |
| [107](issues/107-codex-and-scheduled-chats-use-memory.md) | Codex and scheduled chats use memory | Memory | AFK | built on its own branch (`build/mem-107`) | 106 |
| [108](issues/108-memory-across-several-vaults.md) | Memory across several vaults | Memory | AFK | built on its own branch (`build/mem-108`) | 106 |
| [109](issues/109-memory-load-cap-and-tidy-up.md) | Memory load cap and tidy-up | Memory | AFK | built on its own branch (`build/mem-109`) | 108 |
| [110](issues/110-settings-memory-page.md) | Settings, Memory page | Memory | AFK | built on its own branch (`build/mem-110`) | 108 |
| [111](issues/111-a-chat-with-memory-off.md) | A chat with memory off | Memory | AFK | built on its own branch (`build/mem-111`) | 106 |
| [112](issues/112-team-memories-and-the-admin-switch.md) | Team memories and the admin switch | Memory | AFK | built on its own branch (`build/mem-112`) | 108 |
| [113](issues/113-to-review-list-for-team-memories.md) | To review list for team memories | Memory | AFK | built on its own branch (`build/mem-113`) | 110, 112 |
| [114](issues/114-teams-user-with-no-personal-vault.md) | Teams user with no personal vault | Memory | AFK | built on its own branch (`build/mem-114`) | 112 |
| [115](issues/115-new-memories-on-home.md) | New memories on Home | Memory | AFK | built on its own branch (`build/mem-115`) | 106 |
| [116](issues/116-phone-and-older-apps-check.md) | Phone and older apps check | Memory | HITL | built on its own branch (`build/mem-116`); owner checks open | 106 |
| [117](issues/117-final-memory-check.md) | Final memory check | Memory | HITL | built on its own branch (`build/mem-117`); all checks done | 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116 |

## Owner design decisions, earliest first

Decided on 2026-12-02 and no longer open: several personal vaults can be open at once, as well as several team vaults. Also decided that day: one "Allow external agents" switch, off by default, replaces approving each program, so there is no program identification decision. The tickets are written that way.

- **D1.** Decided 2026-12-02: every agent action on a vault (agent, chat, tool, vault, asset, result, approval answer; self-declared names marked), kept 90 days, encrypted on this computer only, team vault actions also in the team audit log, shown on an "Agent activity" screen in Settings. Gates 010.
- **D2.** Decided 2026-12-03: a separate `vault` parameter (an open vault's id or name) beside unchanged entry ids; optional with one vault open, refused with the open vaults listed when several are open, never guessed. Gates 019, 020, 021.
- **D3.** Decided 2026-12-03: the panel is named "Vaults"; long vault names wrap to a second line, cut short only after two lines with the full name on hover; the panel can be dragged wider. Gates 025, 026.
- **D4.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): the supported versions are the ones the provider stand-ins were recorded against (Claude Code 2.1.335 with Agent SDK 0.3.335; Codex 0.173.0). Older than the oldest tested: no chat starts, with a plain message naming the version needed and how to update. Newer and untested: the chat starts with a quiet note, shown once per version. Settings, AI shows each program's version against the tested one. Gates 035, 044.
  - 2026-12-09: Claude floor set to Claude Code's stable channel 2.1.332 after real runs (decided by default; the owner may revisit). The reply, tool call, saved-and-continued and crash-then-continue real-provider scenarios passed on 2.1.332 with Agent SDK 0.3.335 (`findings/031-extras-2026-12-09.md`). Versions from 2.1.332 to the recorded 2.1.335 count as tested; newer ones still get the note. Codex stays at 0.173.0.
- **D5.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): "This asset in this chat" shows as the short label "This asset" with the tooltip "Allow this kind of action on this asset for the rest of this chat"; Full auto shows on the mode control in a distinct warning colour, with a one-line note under it while it is picked on New chat ("Actions run without asking. Always-ask actions still ask."). Gates 038.
- **D6.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): only screenshots an agent took as tool results are saved, never session card pictures (those are live). Each is kept only on this computer in its own encrypted file beside the chat file, under the chat's key, and dropped after 30 days; the chat keeps a "Screenshot removed after 30 days" placeholder. The user is told plainly once in the chat, and in Settings, that screenshots are kept encrypted on this computer for 30 days and can show anything that was on screen, including secrets. "Delete screenshots now" in Settings removes them all. Gates 041.
- **D7.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): a session opened in a rewound part stays live and stays in the Open sessions list; the rewind marker in the chat lists the sessions opened in the hidden part that are still open, each with "Open in tab" and "Close". Gates 047, 048.
- **D8.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): the chip in the chat header and the New chat choice read "All open vaults", with the tooltip (and, on New chat, the note beside it) "Includes vaults you open later"; a chosen set shows as the vault names, one chip each. Gates 051.
- **D9.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): terminal chats work with "Allow external agents" off. Conduit starts them itself and gives them its own session token, so they are not "outside Conduit"; needing the switch would make users open Conduit to every program on the computer just to use the fallback. They are still treated as external agents: every tool call goes through the external agent approval mode and its questions pop up over the window. Gates 053.
- **D10.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): Conduit never asks for, stores, shows or forwards an API key. A user who wants their own key signs the provider's program in with it, in that program: `claude auth login --console` for Claude Code (kept as its "/login managed key"), and `codex login --with-api-key` (the key piped on stdin) for Codex (kept in its own auth store). Conduit's environment for the programs keeps dropping every key and token, so a stray key never reaches a chat. Settings, AI shows the active method ("Anthropic API key", "OpenAI API key") through the existing sign-in check, with one line of help per program on how to switch to a key. Gates 055.
- **D11.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): the window adds no separate notice that trusted vaults stayed open after window close, screen lock or idle. When it opens again, each trusted vault is still listed as open in the Vaults panel with its Trusted badge, and only the vaults that locked leave the window; the tray's open-vault count (072) stays the one summary while the window is closed. The idle lock follows the same rule as window close and screen lock (trusted stay open, untrusted lock), as spec section 8 and check 061 say. Gates 066, 072.
- **D12.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): one team-wide switch, `teams.agent_trust_allowed`, off by default. Only team admins change it, through the `set_team_agent_trust` server function (a direct row update is refused), and each change goes to the team audit log. Admins turn it on or off in Settings, Team on the desktop ("Agent trust"); members see the same switch there, read only. The desktop reads it with the team's rows when a team vault opens, before a grant, when Settings, Team opens, and every 5 minutes while a team vault is trusted or open; until it has an answer it treats every team vault as not allowed. When it reads "off", trust ends on that team's vaults on that computer. A team vault has no master password, so trusting one needs the admin's allow, the vault open, and the warning confirmed. Start unlock still lists personal vaults only: a trusted team vault has no password or Touch ID entry and opens from the vault list with one click as before, then stays open. The team audit log records agent actions as it already does (each agent change and always-ask reveal in a team vault, with the agent's name, whether it named itself, the tool and the approval; reads and session actions stay in the local log only), plus each switch change and each member's trust grant and removal on a team vault. Gates 073.
- **Phone encryption (085).** Decided by the owner on 2026-12-03: build the one fixed Noise protocol ourselves on each side with only the platform crypto, held to the official and Conduit test vectors, as the 085 findings recommend. Security review as each piece is built; a final outside model review (Mythos, once available) at the end before the phone ships.
- **D13.** Decided by the owner on 2026-12-03. Match the Mac wherever the system allows: the same tray menu and start at login switch, keys in the system key store (Windows through the OS store), Windows Hello working like Touch ID. Where Linux cannot show a tray, the app keeps running in a minimised window. Linux with no key store follows D20. Built and unit tested on this Mac first; checked on the owner's Windows and Linux VMs with a beta at the end. (Question was: Windows and Linux specifics for the tray, start at login and key storage. Gates 074, 075.) 075 answered 057 and 058 from primary sources ([findings](findings/057-058-windows-linux-from-docs.md), with an owner checklist per VM) and made small choices by default on 2026-12-07 (the owner may revisit), listed in the 075 ticket: a Linux tray counts as shown when a status notifier host is registered, the pipe name is left as is pending an owner decision on its two weaknesses.
- **D14.** Decided by default on 2026-12-03 while the owner was away (the owner may revisit): both. The server decides with the `scheduled_runs_allowed` function (team member, or a tier with the new `scheduled_chats_enabled` key: Free off, Pro and Team on); the desktop asks it before each run in the scheduler's check and fire steps and enforces the answer. A refused run waits as "needs Pro or Team" (not an unlock wait); schedules are kept and run again, once, on renewal. Offline, the plan last read from the server decides (profile, else the cached tier copy up to 7 days old), as for cloud backup. Local mode and signed out count as Free. Gates 081.
- **D15.** Decided by the owner on 2026-12-03. The relay runs on the same server as the backend as one more small container behind the existing proxy, with a health check and an uptime alert. Pairing records live in a backend table (so a phone can be removed from any device); presence lives only in the relay's memory, never stored. The owner deploys it; the build tests it locally only. The relay's code lives in this repo in a `relay/` folder next to `appwrite/` (own package, Dockerfile and tests, run locally by the live harness); real server addresses, proxy and monitoring config and keys stay private (owner, 2026-12-03). Open owner question from 084: the production server's CPU, memory and current load. (Question was: How the relay service is deployed and monitored, and whether pairing records and presence use backend tables. Gates 088, 089.)
- **D16.** Decided by the owner on 2026-12-03. The agent decides these following Apple's standard look and the desktop mockups, and shows the owner screenshots to approve before merging. (Question was: iOS design items: SF Symbols for each icon, the two accent colours between phone and desktop, the crowded tab strip, Full auto being easy to miss on the phone's New chat, "This asset in this chat" on iPad, and the screens not mocked (sidebar footer Chats icon, paused and archived chats, the sideways picture, swipe actions, changing mode or reach from the header chips). Gates 093, 094, 100.)
- **D17.** Decided by the owner on 2026-12-03. A phone notification goes away once the question is answered anywhere; opening a stale one shows "Already answered". The notification extension gets only the keys it needs through the app's shared Keychain group. Pushes never name the host, the chat or the work. (Question was: Notifications: a notification answered on the other device must update or vanish; clearing a phone notification the host already answered; the notification extension's limits and how it gets the pairing keys. Gates 097.)
- **D18.** Decided by the owner on 2026-12-03. The relay checks the plan on every connect, so a changed app cannot skip it. Free users see a plan sheet with plain text and no buy link or button. (Question was: How the pairing paid gate is enforced, and where "See plans" leads for Free users (within App Store rules). Gates 098.)
- **D19. Keychain and run-as-Node (spec 10.9).** Decided by the owner on 2026-12-03: fix before release. The Conduit program can no longer be started as plain Node, and the agent helper (MCP server) ships as its own small signed program. Ticket 102.
- **D20. Linux with no system key store.** Decided by the owner on 2026-12-03: never store the session or team key unencrypted; on such computers the user signs in and unlocks again at each start, with a short note saying why. Ticket 104.
- **D21. SSH and RDP passwords.** Decided by the owner on 2026-12-03: they stay in the main process, as VNC passwords do after 071; the window part never receives them. Ticket 103.
- **Where the relay code lives.** Decided by the owner on 2026-12-03: the relay service code goes in this desktop repo next to `appwrite/` (public at release, like the backend). Real server addresses, proxy and monitoring config and any keys stay private (a private ops repo or the server only). Everything stays local until release.
- **D22. Saved secrets in the window.** Decided by the owner on 2026-12-03: saved secrets become write-only in the window for every entry type; the editor never loads an old secret, the entry page gets only the TOTP code, copy and type happen in the main process. Ticket 105.
- **D23. Face ID proof for always-ask answers from the phone.** Decided by the owner on 2026-12-07: always-ask approvals from the phone are signed by a Secure Enclave key that needs Face ID or the passcode, made at pairing; the host verifies the signature. Ticket 094a.
- **D24. How push works, from the 086 spike.** Decided by default on 2026-12-08 (the owner may revisit), following the spike's recommendations: (a) the notification extensions join the relay with a per-pairing relay credential issued by the server, not the account session (keeps D17's "only the keys it needs"); (b) an extension's short lookup must not replace the app's own link to the host; (c) the `api` function sends pushes to APNs directly (token signed with the team's APNs key, a function secret), because Appwrite's adapter never sets `mutable-content` or a collapse id; (d) whether a locked phone shows the question on press and hold follows the phone's own Show Previews setting. Findings: `findings/086-push-on-ios.md`. Gates 097.
- **iOS screens for pairing (090) and Chats (093).** Approved for merge on 2026-12-07 (D16 screenshot review), after the Full auto warning fix.
- **Production database check.** On 2026-12-07 the owner allowed read-only checks on the production server to see why MongoDB uses most of the CPU; nothing is changed there.
- **Windows and Linux testing.** Decided by the owner on 2026-12-03: build and test everything possible on this Mac first; at the very end a beta goes to the owner's Windows and Linux VMs.

15 tickets wait on one of these decisions.

## Work that needs a human or hardware

- **Windows machine:** 057 Spike: Windows without a window, 060 Spike: Windows Hello and TPM prompts, 074 Windows Hello start unlock, 075 Windows and Linux running without a window (also checks the named pipe refuses other Windows users).
- **Linux machine:** 058 Spike: Linux without a window, 075 Windows and Linux running without a window.
- **Provider sign-in (Claude Code and Codex on the test Mac):** 031 Spike: Claude provider checks, 032 Spike: Codex provider checks, 033 Provider stand-ins, 082 Desktop final integration check, 117 Final memory check.
- **Apple push certificates:** 086 Spike: push on iOS, 097 Push with press and hold.
- **Device (iPhone, simulator account, TestFlight):** 116 Phone and older apps check (also needs the latest shipped desktop build), 028 Check: the iOS app against an account whose desktop has several vaults open, 086 Spike: push on iOS, 090 Pair from the phone, 097 Push with press and hold, 101 Phone phase final integration check.
- **App Store:** 098 Paid gate for pairing and the Free plan sheet.
- **Native arm64 shell on the Mac:** 001 Set up desktop mutation testing, 083 Set up iOS mutation testing.
- **Packaged, signed macOS build:** 061 Check: macOS Keychain gap and team vaults on window close, 076 Soaks of 30 minutes and 2 hours on a packaged, signed macOS build.
- **Real VNC servers:** 059 Spike: VNC in the main process.
- **Server sized like production:** 084 Spike: lean relay check.

## Why the prefactors come first

- **002 Prefactor: every session records where it came from.** The secret rule needs each session's entry, and every question must name the vault. This ticket records vault and entry using today's one open vault and routes all seven open paths through one record. The multi-vault work then only keys that record by several vaults, and the session ownership ticket adds the owning chat. The open-session list also stops guessing entries from host and port.
- **003 Prefactor: one tool class map.** Three category maps disagree today and none has delete or always-ask. External agent approval, chat modes, Codex per-tool settings and the always-ask schedule rule all read this one table.
- **004 Prefactor: one approval queue with no timeout.** Today's queue auto-denies after 60 seconds and when no window is open. Every later approval surface plugs into this one queue: the secret rule, external agents, chats, tray notifications and the phone.
- **011 Characterisation tests for today's single-vault behaviour.** Expand and contract for the single vault. Characterisation tests come first. The expand tickets keep the old accessors delegating, so each migrate batch stays green alone. The contract ticket waits on every batch. Batches follow the code's seams: locking, opening (split into sync and leases, startup and unlock, backups), MCP entry and credential tools, MCP document and knowledge base tools, MCP session tools, in-app screens, manual sessions.
- **030 Prefactor: move every stored-secret caller to the async OS secure-store API.** Saved chats are built straight on the secure-store API that survives Electron 46.
- **056 Prefactor: one main window reference.** It must land before the hidden session host window adds a second long-lived window, or the "first window" lookups and the second-launch bug break the chat path.
- **069 VNC connects and logs in from the main process.** VNC moves into the main process before the view changes, so agent VNC tools work with no window before the old view is replaced.

## Where the order differs from the spec's steps

- Session vault and entry (002) moved into phase 1. The secret rule cannot work without it.
- The tool class map (003) and the no-timeout queue (004) moved into phase 1. The spec puts modes and the no-timeout rule in step 3, but phase 1 needs both for external agents. Doing them once avoids rework.
- Characterisation tests (011) and the heartbeat spike (012) have no blockers, so they can run during phase 1. They still finish before any phase 2 refactor ticket.
- The chat parts of step 2's tests moved to phase 3 (052): "pauses only its chats", "warns when a vault in use is locked" and "Free plan pauses chats". Chats do not exist until phase 3, so phase 2 covers only per-vault session closing.
- Removing the six terminal agents (029), the secure-store prefactor (030) and the main window prefactor (056) have no blockers and can start any time.
- Notifications are split: in-app notices in phase 3 (039); OS notifications and the tray badge in phase 4 (072), as the spec places them.
- Windows and Linux work trails its macOS ticket as separate HITL tickets (074, 075), so the macOS path is not blocked on hardware agents lack.
- The owner's switch decision (2026-12-02) replaced first-connect approval (draft 8) with the "Allow external agents" switch (007) and removed the identification spike (draft 7) and Windows and Linux identification (draft 12). The Windows named pipe check the spike held now sits in the switch ticket (007), with its real-machine check in 075.
- Phone scheduled-chat controls (099) wait on desktop scheduled chats (078).
- Where phase 1's code lives is settled by the owner: everything stays local or on the private integration branch until the whole rework is ready. The secret leak fix ships inside the rework, not as a separate hotfix.
- Reading every typing handler that takes a secret reference is the first criterion of the secret rule ticket (006), not its own spike. It is read-only and gates only that ticket.
- Six tickets the draft flagged as too big were split into smaller vertical slices: see the mapping below.
- The final checks (082, 101) also wait on tickets nothing else depended on, so nothing is left out of the last check: 009, 010, 031.

## Risks in this breakdown

- Expand and contract assumes each migrate batch stays green alone because the old accessors still exist. Locking per vault (015) changes behaviour the opening batches (016 to 018) rely on. If it cannot land alone, those batches share the private integration branch and green is promised only at the contract ticket (024).
- Unsure edges. Grant trust (063) waits on locking a vault in use (052) only for "Trust this vault" in a paused chat; splitting that part off would let trust start earlier. The secret rule (006) waits on the queue (004) only so the off-asset case asks instead of refusing. Running from the tray (072) may also need the windowless session tickets (067 to 071); they are inputs to the soaks (076) instead.
- The VNC password moves out of the renderer in the frame viewer ticket (071), not in the protocol ticket, because the old view still connects by itself until then.
- The 80 percent mutation mark on Windows Hello and the Face ID gate may give no real signal, like other Electron-only code. Expect harmless-survivor lists, or the owner accepting real-machine and live-suite cover for those parts.
- With "Allow external agents" on, any program running as the user can connect and act under the external agent approval mode. Conduit cannot tell programs apart, and the action log (010) records only the name a program gives itself (accepted risk AR11 in the spec).
- Conduit's own chats are told apart from outside programs by a per-session token in their environment. Another program running as the same user may be able to read that token and pass as a Conduit chat with the switch off. The switch ticket (007) checks how exposed the token is.
- Current users who rely on external agents lose them until they turn the switch on. The update notice (007) is the only mitigation.
- HITL work clusters on provider sign-in and on Windows and Linux machines. It can become the critical path even though most tickets are AFK.
- Changing the MCP tool shape (019, 020, 021) changes what external agents see. Tool descriptions and agent instructions change in the same tickets, or external agents will call tools wrongly in between.
- Real-provider runs use some of the owner's own plan. The amount is not verified.
- Provider programs change almost daily. Recorded stand-ins fail loudly on a changed shape, but a breaking change late in the build could force design changes.

## Draft to final numbering

Draft numbers from the approved breakdown, mapped to the files here. The six split tickets have more than one number.

1 to 001, 2 to 002, 3 to 003, 4 to 004, 5 to 005, 6 to 006, 7 removed, 8 to 007, 9 to 008, 10 to 009, 11 to 010, 12 removed, 13 to 011, 14 to 012, 15 to 013, 16 to 014, 17 to 015, 18 to 016 + 017 + 018, 19 to 019 + 020, 20 to 021, 21 to 022, 22 to 023, 23 to 024, 24 to 025, 25 to 026, 26 to 027, 27 to 028, 28 to 029, 29 to 030, 30 to 031, 31 to 032, 32 to 033, 33 to 034, 34 to 035 + 036 + 037, 35 to 038, 36 to 039, 37 to 040 + 041, 38 to 042, 39 to 043, 40 to 044 + 045 + 046, 41 to 047, 42 to 048, 43 to 049, 44 to 050, 45 to 051, 46 to 052, 47 to 053, 48 to 054, 49 to 055, 50 to 056, 51 to 057, 52 to 058, 53 to 059, 54 to 060, 55 to 061, 56 to 062, 57 to 063, 58 to 064, 59 to 065, 60 to 066, 61 to 067, 62 to 068, 63 to 069 + 070, 64 to 071, 65 to 072, 66 to 073, 67 to 074, 68 to 075, 69 to 076, 70 to 077, 71 to 078, 72 to 079, 73 to 080, 74 to 081, 75 to 082, 76 to 083, 77 to 084, 78 to 085, 79 to 086, 80 to 087, 81 to 088, 82 to 089, 83 to 090, 84 to 091, 85 to 092, 86 to 093, 87 to 094, 88 to 095, 89 to 096, 90 to 097, 91 to 098, 92 to 099, 93 to 100, 94 to 101.
- **D25. Release path and UI calls.** Decided by the owner on 2026-12-09: a beta (`v0.19.0-beta.N`) goes out first, then 0.19.0. The iPad screenshots (D16) are approved. Open UI and design calls get the build's best guess now; the owner does one UI pass at the end of the build.
