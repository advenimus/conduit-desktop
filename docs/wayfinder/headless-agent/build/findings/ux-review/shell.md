# UX review: shell, Settings and first run

Branch `build/ux-review-shell` (from `advenimus/headless-remote`, app 0.19.0-beta.1). Review only, no app code changed.

## Counts

| Severity | Count | Ids |
|---|---|---|
| broken | 1 | S1 |
| confusing | 5 | S2 to S6 |
| rough | 11 | S7 to S17 |
| polish | 5 | S18 to S22 |

Ranked worst first. Severity words: broken = does not do what it says; confusing = a user will stop and wonder; rough = works but uneven or hard to find; polish = small.

## How it was reviewed

- The real app, driven by the live harness (`scripts/verify/ux-review/`, not shipped), against the local Appwrite. Pro, Free, Team admin, Team member and no-account users.
- Light and dark, at 1440x900, 1024x700 and 1920x1080. The wide window comes out 1920x1050, because the screen's work area is 1050 high.
- Screenshots are page captures plus the toast overlay window. The macOS window buttons are drawn in. Native menus and notifications are not captured.
- The tray menu and desktop notifications were read from the main process code: the real `trayMenu`, `trayStatus`, `askerOf` and `wantOf` were run on sample questions (see S19).
- Title bar and drag regions were measured in the DOM, not judged by eye. Contrast was measured for every visible text node.
- Skipped on purpose (another agent has them): chat model choice before the first message, the chat top bar padding, the provider switch in the chat header.
- Not covered: Windows and Linux, a real phone, real desktop notification rendering, screen readers.

### Things that need no fix

- The old docked/floating sidebar no longer exists. The model now is chats left, sessions middle, vaults right, with a hide button per side and one shared rail (Chats / Vaults switch) when the sessions would get under 480px. It folds at 1440 only when the AI panel is open, and always at 1024.
- Drag regions are right on every screen at every size: the whole top band drags on Auth, Onboarding and the Hub; in the main window only tabs and buttons are no-drag.
- Contrast passes WCAG AA for all text in both modes. Lowest is 4.8:1 (tab labels in dark). Only disabled buttons fall under, which is allowed.
- Dark and light are consistent. Light needs more toast edge (S14).
- Settings, Remotes empty state, the trust dialog and the Scheduled chat dialog are well written. The trust dialog is the model for how to explain a risky switch.

Layout overview: [normal](shell-layout-normal.png), [small](shell-layout-small.png), [wide](shell-layout-wide.png), [light](shell-light-main.png).

---

## S1. broken: Settings and What's New cannot open on the Vault Hub

- Screen: Vault Hub, right after sign-in or at launch.
- What's wrong: `src/App.tsx` returns the Hub layout before it reaches `<SettingsDialog>` (line 1148) and `<WhatsNewDialog>` (line 1215), which only exist in the main layout. On the Hub, the "Open Settings" button of the "External agents are now off" notice, Cmd+, and the app menu all set state and show nothing. After the user opens a vault, Settings pops up out of nowhere. The Hub itself has no Settings, account or Sign Out control (its only buttons are New Vault, Open Vault File, Upgrade to Teams). The notice and What's New both fire at launch, which is when most existing users are on the Hub.
- Evidence: harness dispatched `conduit:settings` on the Hub, `[data-cv-settings]` was absent; after opening a vault the dialog was there.
- Screenshots: [notice on the Hub](shell-s01-hub-notice.png), [Settings event does nothing](shell-s01-hub-settings-nothing.png), [Settings appears after the vault opens](shell-s01-settings-pops-later.png).
- Suggested fix: render the shared dialogs (Settings, What's New) once above both branches, the way the Hub already hosts `UnlockDialog`. Add a Settings and account entry to the Hub header so a signed-in user can reach Sign Out and the AI switch without opening a vault.

## S2. confusing: upgrading users would see 0.18.3 notes, and none of the new features

- Screen: What's New dialog (auto-opens on upgrade to a stable release).
- What's wrong: `release-notes/manifest.json` tops out at 0.18.3 (`docs/releases/v0.19.0.md` is written but not in the manifest). `WhatsNewDialog` falls back to the first manifest entry when its version is missing, so 0.19.0 users get "Try New Features Early" from 0.18.3, page 1 of 5. Chats, approval modes, trusted vaults, phone remotes and scheduled chats are announced nowhere in the app except the one External agents notice. Beta builds with no notes mark themselves seen and show nothing.
- Screenshot: [What's New on 0.19.0-beta.1](shell-s02-whats-new-old-notes.png) (opened by hand, since beta marks itself seen).
- Suggested fix: add the 0.19.0 entry and GIF to the manifest as part of the release steps. In the dialog, if the version has no entry, say "No notes for this version" instead of showing another release's.

## S3. confusing: Free plan gating is inconsistent, and Remotes ends in a dead end

- Screen: Settings, Remotes, Backup, Scheduled, with a Free account.
- What's wrong: three different ways to say "Pro and Team".
  - Remotes shows the same primary "Pair a remote" button as a Pro user. Only after clicking does a dialog say "Pairing a phone is part of Pro and Team." with just Close. No plan badge, no trial path.
  - Cloud Backup shows a "Pro and Team" pill and a disabled switch (good).
  - Scheduled chats lets a Free user create one, and only a later warning line explains it will not run. The Free dialog has no plan note.
  - Naming also drifts: "Pro and Team" (Settings), "Teams Plan" and "Upgrade to Teams" (Hub), "Team Member" (Account), "Pro" trial (panel).
- Screenshots: [Free Remotes](shell-s03-free-remotes.png), [the dead end](shell-s03-free-pair-dead-end.png), [Free Backup (the better pattern)](shell-s03-free-backup.png).
- Suggested fix: one pattern for every Pro feature. A "Pro and Team" pill beside the title, the action disabled or replaced by the plan's own button ("Start free trial" when the trial is unused). Pick Team or Teams once. Tell a Free user on the Scheduled "New" dialog that runs need Pro.

## S4. confusing: Sign out asks "Confirm" without saying what

- Screen: Vault panel footer, Settings, Account.
- What's wrong: the panel's sign-out icon turns the footer into a red "Confirm" and "Cancel", with the email cut to "verify-2026121...". There is no question and no consequence. Settings, Account asks "Sign out?" in a different layout. Neither says what really happens: vaults lock, trust ends, running chats and agent sessions stop, the paired phone link ends. The footer confirm also stays on screen while Settings is open on top of it.
- Screenshot: [both confirms at once](shell-s04-signout-panel.png).
- Suggested fix: one `ConfirmDialog` for both entry points: "Sign out of Conduit? Open vaults lock and agents lose access. Running chats stop." Buttons "Sign out" and "Stay signed in".

## S5. confusing: "Not trusted" reads like a warning on the safe default

- Screen: every vault row in the Vaults panel.
- What's wrong: each vault says "Not trusted" in small grey text next to the lock. A first-time user reads that as "this vault is unsafe". It is actually the normal state: agents cannot use the vault while it is locked. It is also a real button (it opens the trust dialog) drawn as faint text, while "Trusted" is a bordered accent badge, so only a hover tooltip says it can be clicked. The dialog it opens is clear and good.
- Screenshot: [trust dialog](shell-s05-trust-dialog.png), vault row at the top right of [the layout](shell-layout-normal.png).
- Suggested fix: name the state by what it does ("Agents: ask first", or just hide it until trust is possible) and draw it as a button (border or chevron). Keep "Trusted" as is.

## S6. confusing: two AI entry points, and opening one reshuffles the layout

- Screen: main window, Chat tab, robot button, engine picker.
- What's wrong:
  - The Chat tab (New chat) is the chat. The robot button ("Toggle AI Panel") opens a terminal pane that runs the real Claude Code or Codex program, including its own first-run theme picker. Nothing tells a new user which one to use or how they differ.
  - The engine picker copy says "Pick which one to use — you can change this any time in Settings > AI > Agent." There is no "Agent" tab (the tab is "AI"), and it uses an em dash.
  - Opening the AI panel at 1440 folds Chats and Vaults into one rail with a Chats / Vaults switch. The vault tree the user was just using vanishes behind a tab.
- Screenshots: [before](shell-s06-before-ai-panel.png), [after: reflow and engine picker](shell-s06-ai-panel-reflow.png), [light, real Claude first-run in the panel](shell-light-ai-panel.png).
- Suggested fix: name the robot button "Agent terminal" (tooltip: "Run Claude Code or Codex in a terminal"). One line in the picker about chat versus terminal. Fix the path to "Settings, AI". Open the AI panel without folding the vaults: keep the vault pane and fold Chats instead, or open the panel over the middle.

## S7. rough: the Scheduled chat dialog vanishes when the window is resized

- Screen: New scheduled chat dialog, window crossing about 1190px (Chats and Vaults fold into one rail).
- What's wrong: `AppShell` renders `<ChatsPane>` in one place and `<SideRail>` in another, so `ChatList` and `ScheduledChats` remount at the breakpoint. The dialog and its typed Name and Instructions are lost with no message. Rename and delete confirms in the chat list have the same cause. (The Settings and Pair dialogs live above the shell and survive.)
- Evidence: filled the dialog at 1440, resized to 1024: no `[data-dialog-content]` left.
- Screenshots: [dialog at 1440](shell-s07-sched-dialog-open.png), [same window at 1024](shell-s07-sched-dialog-gone.png).
- Suggested fix: keep `ChatList` mounted in one place (move the container with CSS or a portal), or hold the dialog state in a store or at App level like Settings.

## S8. rough: Scheduled chats are hard to find and the empty state says nothing

- Screen: Chats pane footer.
- What's wrong: scheduled chats hide in a collapsed "Scheduled" row at the very bottom of the left pane, with no badge or hint. Opened, the empty state is just a "New scheduled chat" button under a small "Scheduled" label (same word twice, row and heading). There is no line on what it is, unlike "No chats yet / Chats with an agent show up here" above it. The idea only gets explained inside the dialog.
- Screenshot: [empty Scheduled](shell-s08-scheduled-empty.png).
- Suggested fix: an empty state with one sentence ("Run a chat on a timer, like a daily disk check") and the button. Consider showing it above the footer once the user has a chat that finished.

## S9. rough: session tabs lose their names at the default window size

- Screen: tab strip at 1440, and with both side panes hidden.
- What's wrong: with Chat and Home pinned in the same strip, three session tabs shrink to icon, dot and close. A Terminal, a Runbook and a second shell look the same, and which dot belongs to which session is unclear. With both side panes hidden, names cut to "Te...", "Ru...", "w...". At 1024 the third tab is clipped with no overflow control. Cause: `.cv-tab` shrinks with `min-width: 78px`, and the pinned Chat and Home tabs keep their full labels.
- Screenshots: [1440](shell-s09-tabs-1440.png), [panes hidden](shell-s09-tabs-hidden-panes.png), [1024, third tab clipped](shell-s20-hidden-panes-small.png).
- Suggested fix: make Chat and Home icon-only (tooltips) so session names keep room, raise the minimum label width to about 6 characters, and let the strip scroll with fade edges before it clips.

## S10. rough: the AI settings tab is one long flat page, and the dialog does not grow

- Screen: Settings, AI (and every tab at 1920).
- What's wrong:
  - The page is 1229px tall in a fixed 498px body. The new controls (approval mode, Delete old chats, Screenshots in chats, providers) are below the first screen or off it. No section headings: Default Engine, Working Directory, external agents, mode, chat cleanup, screenshots, MCP setup, font size and provider status are all one stream.
  - Label styles mix on one page: "Default Engine" and "Default Working Directory" (Title Case section label) beside "Allow external agents" and "Delete old chats" (sentence case row titles).
  - "External agent approval mode" also governs terminal chats ("One mode for every external agent and every terminal chat"), so the name undersells it. When "Allow external agents" is off, the mode picker looks unchanged. The mode help is one dense paragraph of three definitions.
  - The dialog is a fixed 768 by 610 at every window size. At 1920x1050 it is a small island, and a tall window cannot show more of a long tab.
- Screenshots: [top](shell-s10-ai-top.png), [scrolled](shell-s10-ai-scroll1.png), [at 1920](shell-s10-wide-dialog.png).
- Suggested fix: group with `SectionHeader`s ("Chats", "External agents", "Providers"); put the three approval modes in a `ChoiceCard` or `Radio` list with one line each; rename to "Approval mode for terminal chats and outside programs"; let the body height follow the window (about 70vh, max 720px).

## S11. rough: Settings tabs do not look like one family

- Screen: Settings, all tabs.
- What's wrong:
  - Headings: Agent activity, Remotes and Team use a `SectionHeader` with a grey description; Backup uses an icon plus bold Title Case ("Local Backup", "Backup History"); Sync uses "Multi-device sync"; Mobile uses "Conduit Mobile"; Account and Appearance use plain bold labels; Sessions, Web has no heading.
  - Casing: Title Case ("Default Shell", "Terminal Font Size", "Cursor Blink", "Local Backup") against sentence case ("Allow external agents", "Delete old chats", "Unlock automatically at startup").
  - Controls: Backup and AI use switches, Sessions, Web and Terminal use checkboxes for the same kind of on/off setting.
  - Save and Cancel sit under every tab, including ones with nothing to save (Agent activity, Sync, Mobile, Remotes, Team, Account). Some of those act at once (Pair, Remove, Sync now) and some need Save, with no sign which.
  - Words: Account says "Tier" while everything else says "plan".
  - Mobile and Remotes sit side by side, one to get the app and one to pair the phone. The Mobile tab also tells every user "On the Free plan a vault can be open on one device at a time", including Pro users, and repeats the Sync tab.
- Screenshots: [Backup heading](shell-s11-backup-heading.png), [Account heading](shell-s11-account-heading.png), [checkboxes on Web](shell-s11-web-checkboxes.png).
- Suggested fix: one `SectionHeader` (sentence case, optional description) per tab. Use `Switch` for on/off. Hide the footer on tabs with no form (show "Close"), or save each change at once everywhere. "Tier" becomes "Plan". Merge Mobile into Remotes as "Phone": app download on top, paired phones below. Show the Free-plan sentence only to Free users.

## S12. rough: the pairing dialog uses "remote" and leaves out the phone side

- Screen: Settings, Remotes, Pair a remote.
- What's wrong: "remote" is the app's word, not the user's: the empty state says "Pair your phone with this computer", the button says "Pair a remote", the dialog title says "Pair a remote". "Scan this with Conduit on your phone" does not say where in the phone app to go. The compare step ("Check the code ... Does Chris's iPhone show the same code?") does not say why. The paired state is good ("never sees passwords and cannot take over a session").
- Screenshots: [QR](shell-s12-pair-qr.png), [compare](shell-s12-pair-compare.png).
- Suggested fix: title "Pair your phone". QR step: "On your phone, open Conduit, go to <menu path>, and scan this." Compare step: "Make sure both screens show this code. If they differ, choose They differ, because someone may be in between." Rename the tab "Phone" or "Paired phones" (see S11).

## S13. rough: onboarding is out of date for 0.19

- Screen: first-run onboarding (7 steps for Pro).
- What's wrong:
  - It never mentions the Chat tab, approval modes, trusted vaults, remotes or scheduled chats. The "AI Assistant" step is tagged Pro and promises "Multiple AI engine support with configurable providers" and "Context-aware: the AI sees your active session", which no longer describes Claude Code and Codex chats.
  - "Unix socket protocol for secure local communication" is jargon in a first-run bullet.
  - Escape finishes the whole tour at once (`OnboardingWizard`), so a stray key press ends it for good.
  - The videos show an older look (the Windows desktop and the old tree) and the "Cross-platform support for macOS and Windows" line leaves out Linux.
  - After onboarding the user lands on the Hub, with a Team upsell as its only right-hand content.
- Screenshot: [AI Assistant step](shell-s13-onboarding-ai-step.png).
- Suggested fix: replace the AI step with "Chats and approvals" (what the three modes mean), add "Your phone" and "Trusted vaults" as one short step each, drop the socket line, make Escape ask first (or do nothing), and recapture the videos.

## S14. rough: toasts cover the footer, expire unseen, and are faint in light mode

- Screen: toasts at the bottom right.
- What's wrong:
  - The stack sits over the Vaults panel footer. With four toasts the Settings gear and the footer row are covered or half covered. A persistent toast (the External agents notice) does the same until closed.
  - From the code, not reproduced live: a toast's 5 second timer starts when it is raised (`Toast.tsx`, `duration ?? 5000`), and the overlay hides while the main window is unfocused (`overlay-manager.ts`). A toast raised while the user is in another app expires before they see it. The tray's native notifications cover only questions and unlock waits.
  - In light mode a toast on the white panel has almost no edge.
- Screenshots: [dark](shell-s14-toasts-dark.png), [light](shell-s14-toasts-light.png).
- Suggested fix: raise the stack above the footer (bottom offset about 48px) or move it to the middle column; pause timers while unfocused and restart on focus; give light toasts a shadow.

## S15. rough: "Ignore Certificate Errors" is a plain checkbox

- Screen: Settings, Sessions, Web.
- What's wrong: it sits beside "Enable Autofill" as an equal option, with no warning. It turns off TLS checks for all web sessions by default.
- Screenshot: [Web tab](shell-s11-web-checkboxes.png).
- Suggested fix: warning tone on the row, text "Only for sites you trust, like a lab router. Attackers on your network could read what you type." Default off per entry rather than global if possible.

## S16. rough: provider status is jargon, and there are two terminal font sizes

- Screen: Settings, AI (Providers on this computer, Terminal Font Size) and Sessions, Terminal.
- What's wrong:
  - Each provider shows "Version 2.1.341, newer than the tested 2.1.335", a file path, and "Sign-in not checked yet". A non-technical user cannot tell if anything is wrong or what to do. The sign-in check only runs when they click "Check sign-in".
  - AI has "Terminal Font Size 13px" and Sessions, Terminal has "Font Size (14px)". Both say terminal.
- Screenshots: [providers](shell-s16-providers.png), [terminal font](shell-s22-terminal-font.png).
- Suggested fix: run the sign-in check when the tab opens; show "Working" or "Needs attention: sign in" first, with version and path behind a "Details" toggle; rename the AI one "Agent terminal font size" or share one setting.

## S17. rough: Team tab places Agent trust last, and a member can hit a dead-end error

- Screen: Settings, Team; opening a team vault.
- What's wrong:
  - The Agent trust switch, the one new control on this tab, is below Members and Team Vaults and half cut off in the 500px body.
  - When opening a team vault, a member without an identity key sees "No identity key found. Set up your identity key first." with only Cancel and Try Again, no way to set it up. (There is a `DeviceSetupDialog`; the harness member may have skipped it, so check whether a real member is routed to it before this.)
- Screenshots: [Team admin](shell-s17-team-admin.png), [identity key error](shell-s17-identity-key-error.png).
- Suggested fix: put Agents first or add a header link; give the error a "Set up now" button that opens `DeviceSetupDialog`.

## S18. polish: em dashes in UI text

About 40 user-facing strings use an em dash, against the writing rule. By file:
- `src/stores/entryStore.ts` (5 toasts: "Entry limit reached — upgrade ...", "This entry is locked — ...")
- `src/components/onboarding/onboarding-steps.ts` (8)
- `src/lib/errorMessages.ts` (11 connection errors)
- `src/components/ai/EnginePicker.tsx`, `src/App.tsx` ("Working offline — using cached features"), `src/components/layout/VaultPanel.tsx` ("Pro Trial — N days left")
- `src/components/entries/EntryTree.tsx` (3), `CommandTab.tsx`, `StartupStatus.tsx`, `WebAutofillBar.tsx`, `RdpView.tsx`, `CloudRestoreDialog.tsx`, `TeamSyncIndicator.tsx` (2), `electron/ipc/command.ts` (2)

Suggested fix: sentences or a colon; one pass, then a lint rule for `—` in string literals.

## S19. polish: raw tool names and "self-declared" in Agent activity, tray and notifications

- Screen: Settings, Agent activity; tray menu; desktop notifications.
- What's wrong (sample output from the real code):
  - Agent activity rows read `entry_list`, "Claude Code (self-declared) in Acme Infrastructure", "Allowed by the Ask for changes mode", with seconds in a US date. The 5-line description above the list is dense.
  - Notification titles: "Claude Code (self-declared) needs your OK". Bodies: "Terminal execute on web-01: df -h", "Knowledge search: backup runbook", "Local shell create" (no verb, no target). An always-ask reveal reads "See the password DC-01 on Domain Admin" (DC-01 is the asset, Domain Admin the credential).
  - Notification buttons are "Once", "Deny", "Open chat". They match the words on the approval cards, but "Once" alone on a banner has lost its noun ("Allow once").
  - The tray menu is sound (Needs you, Working now, "1 vault open, 1 locked", Quit says what it stops) but "Credential Picker" is Title Case among sentence-case items, and "Start at login" lives only in the tray, not in Settings, General.
  - The scheduled-unlock notice is good: "Check disk space waits for an unlock. Its run is due. Unlock Acme in Conduit to start it."
- Screenshot: [Agent activity](shell-s19-agent-activity.png).
- Suggested fix: map tool ids to plain phrases ("Listed entries", "Ran a command on web-01: uptime", "Opened a terminal"); drop "(self-declared)" from titles and show "Claude Code (unverified name)" only in details; button "Allow once" on banners; add "Start at login" to General.

## S20. polish: with the side panes hidden, the tab strip crowds

- Screen: window with Chats and Vaults hidden.
- What's wrong: the strip starts with a speech-bubble "Show chats" button, then the Beta pill, then a "Chat" tab with the same speech-bubble icon, then Home. Two identical icons side by side do different things, and the pill sits between a button and a tab.
- Screenshot: [hidden panes at 1440](shell-s09-tabs-hidden-panes.png).
- Suggested fix: give "Show chats" a panel-left icon, and put the Beta pill after the tabs or in the window controls area.

## S21. polish: closing Settings drops edits silently; the focus ring is 1px; the shortcut hint is Windows-style

- Screen: Settings, keyboard use.
- What's wrong: Escape and Cancel close Settings and revert, with no "Discard changes?" even after edits (`handleCancel`). The global focus ring is `outline: 1px` inset (`base.css`), thin on dark panels and on icon buttons in the tab strip. The gear tooltip hard-codes "Settings (Ctrl+,)" on a Mac, where the shortcut is Command+,.
- Suggested fix: confirm on Escape only when settings changed; 2px ring with an offset on `:focus-visible`; read the platform for shortcut hints.

## S22. polish: terminal font preview shows empty boxes

- Screen: Settings, Sessions, Terminal.
- What's wrong: the sample line `~/conduit $ ls -la 00 1lI {} =>` ends in five empty boxes with the default font. It reads as a rendering bug.
- Screenshot: [terminal font](shell-s22-terminal-font.png).
- Suggested fix: show those glyphs only when "Browse Installed Fonts" picked a Nerd Font, or add one line saying the boxes mean the font lacks them.

---

## Top 10, in one line each

1. S1 (broken): Settings and What's New cannot open on the Vault Hub, so the External agents notice button does nothing.
2. S2 (confusing): the What's New manifest has no 0.19.0 entry, so upgraders see 0.18.3 and no new feature is announced.
3. S3 (confusing): Free users get an inviting Pair button that dead-ends, and plan gating looks different on every screen.
4. S4 (confusing): Sign out confirms with a bare red "Confirm" and never says vaults lock and agents lose access.
5. S5 (confusing): "Not trusted" on every vault reads as a warning on the safe default, and is a hidden button.
6. S6 (confusing): Chat tab and robot AI panel look like the same thing, the picker points to "Settings > AI > Agent", and opening the panel reshuffles the layout.
7. S7 (rough): the Scheduled chat dialog and typed text vanish when the window crosses the fold.
8. S8 (rough): Scheduled chats hide in a collapsed footer row with an empty state that explains nothing.
9. S9 (rough): session tabs lose their names at 1440, so three tabs look the same.
10. S10 (rough): the AI settings tab is a 1229px flat page in a fixed 500px body, with the new approval controls below the fold.

---

## Fixed

Branch `build/ux-fix-shell`. The driver ran again for these (dark, 1440x900, local Appwrite). After-screenshots sit beside this file.

| Id | What changed | After |
|---|---|---|
| S1 | Settings, About, What's New and Feedback are hosted once and rendered on the Vault Hub too. Test first: four tests in `src/App.test.tsx` failed on the old code. | [Settings opened from the Hub, the toast on the left so Cancel and Save show](shell-after-s01-hub-settings.png) |
| S2 | The manifest leads with 0.19.0 and its picture. The picture is a real capture (`scripts/verify/capture-whatsnew-chat.mjs`): a chat in Ask mode, the message, the approval card. It stops on the approval card; the script does not answer it. A test keeps the manifest's first entry equal to the app's version. | [What's New on 0.19.0](shell-after-s02-whats-new.png) |
| S3 | One pattern for a Pro feature: a "Pro and Team" pill beside the title, the action off, one plain line ("Pairing a phone is part of Pro and Team.", "Cloud backup is part of Pro and Team."), no buy link. Shared in `PlanBadge` and `planCopy`. The plan is called Team, not Teams (Plan row, onboarding badge, team vault in-use dialog). Not done here: the Scheduled dialog's Free note (chat agent's file) and the Hub and vault menu "Upgrade to Teams" lines (vaults agent's files). | [Free, Paired phones](shell-after-s03-free-remotes.png), [Free, Backup](shell-after-s03-free-backup.png) |
| S4 | One question for both entry points: "Sign out of Conduit? Open vaults lock and agents lose access to them. Chats that use those vaults pause until you sign in and unlock again." Buttons "Sign out" and "Stay signed in". | [from the panel](shell-after-s04-signout-panel.png), [from Settings](shell-after-s04-signout-settings.png) |
| S6 | The robot button is "Agent terminal" with the tooltip "Run Claude Code or Codex in a terminal". The picker says which program the terminal runs, points at Settings, AI, and sends approval chats to the Chat tab. Opening the panel keeps the vault tree in front on the rail. | [AI panel open](shell-after-s06-ai-panel-reflow.png) |

Also fixed, without a before and after picture: S10 (frame only: the body follows the window, 500 to 720px), S11 (sentence case, Account heading, Plan not Tier, switches for on and off in Sessions, "Done" on tabs with nothing to save, the Free-plan sentence only for Free), S12, S13, S14 (while any dialog is open the toast stack sits bottom-left, so it never covers a dialog's footer buttons), S15 (warning text only), S16 (the two terminal font size labels), S17 (Agents first), S19 (Allow once in notifications, sentence case in the tray, shorter activity text and no seconds), S20 (the icon only; the Beta pill stays where it is), S21 (Discard changes question), S22.

Not fixed, with the reason:

- S17, identity key error: a harness artifact. The review sent the `conduit:team-vault-unlock` event straight to the app. Opening a team vault from the Hub and from the Vaults panel first reads `identity_key_exists` and opens the device setup dialog when there is no key (`VaultHub.tsx`, `open-team-vault.ts`).
- S19, "(self-declared)": kept. It tells the user the name was claimed by the program, not checked by Conduit; the cards use it too. Tool ids in Agent activity stay bare, as decided for chat tool rows.
- S19, "Start at login" in Settings, General: needs a new settings channel between the window and the main process, so it is a feature, not a wording fix. The tray still has it.
- S21, focus ring and shortcut hint: done in the vaults branch (`shortcutLabel.ts`, the icon button ring).
- S13, the onboarding videos still show the older look. They need a recapture, and the removed AI Assistant video is gone.
- S11, Backup, Sync and AI headings: the live suites match their exact label text, so they were not renamed.
- S15, "default off per entry": changes what the setting does.
