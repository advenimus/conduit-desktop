# Fit check: does the whole desktop app fit the chat-first, many-vaults model?

Private plan. Do not push or publish. Asked by the owner on 2026-12-11: "Reconsider the full plan, ensuring that we fully implemented it, but also the desktop app: are we thinking about the full experience of all these new features and how they best fit into everything here?"

How it was checked:

- Five Sonnet reviewers (the menus one read code only; its live menu dump was skipped because the shared live lock was busy), one area each: menus, shortcuts and tray; the "front vault" idea; Settings, onboarding and first run; the main surfaces walked live; plan versus build, docs and dead code. An Opus lead split the work, re-checked the key claims in code and wrote this.
- Code read at the integration tip `d4cdf81f`. Being built at the same time, so noted for fit only: build/chat-picker (model, effort, mode and reach in the message box) and build/chat-sessions (sessions nested under their chat, one tab per chat with sub-tabs). That tip already holds build/vault-actions (vault menu per row, Close vault, Remove from list, File menu with Lock All Vaults), build/stay-in-chat and the removal of the old agent side panel. Two of the owner's three examples are already fixed there: the File > Vault Management submenu is gone, and the startup vault can be closed or removed from the list from its own menu.
- Live runs used the review driver with isolated apps, the provider stand-ins, a Pro test user and two or three open vaults, at 1440x900 dark and a few at 1024x700. Some live shots were taken one or two merges before the tip and still show the robot "Agent terminal" button; that button is gone at the tip.
- Screenshots are in [fit-check/](fit-check/). Names start with the area: `menus-`, `vaults-`, `settings-`, `surfaces-`.
- Not checked: Windows and Linux, light mode, a session opened by a chat (no stand-in recording opens one, so chat-owned session labels are read from code), the phone app itself.

Sizes: S is under a day, M is one to three days, L is more.

---

## 1. Top 10 changes that matter most

### 1. The app opens on the old Home dashboard, and Home shows one hidden vault

- Wrong today: every launch lands on Home, not Chat. Home says "Welcome to Conduit. Create your first entry or connect to a remote host." and never mentions chats. Every number and card on it (the "3 entries and 0 folders" heading, Vault status, Overview, Favorites, Open now, Recently connected, Needs attention, its search box) counts only the vault last clicked, and nothing names it. The Vaults footer in the same window says "7 items in 3 vaults" ([vaults-02](fit-check/vaults-02-home-front-work.png), [vaults-03](fit-check/vaults-03-home-front-clinic.png), [surfaces-01](fit-check/surfaces-01-shell-first-launch-one-empty-vault-1440.png)). With an empty vault in front, Home shows the first-run Welcome even when another vault is full ([surfaces-03](fit-check/surfaces-03-home-1440.png)). Code: `DashboardOverview.tsx`, `home/storeSelectors.ts`, `dashboardApi.ts`, `WelcomeBlock.tsx`.
- Change: open on the Chat tab. Slim Home to what has no other home (Recently connected, Needs attention, Agent learnings), count every open vault and name the vault on each row. Drop the parts that repeat other places: Open now (repeats Open sessions), Favorites (repeats the star filter), the search box (repeats the Vaults search, but for one vault), Vault status (repeats the footer icons). Put "Start a chat" in the empty-vault welcome.
- Size M. Owner design call (what Home is for now).

### 2. With no vault open, the whole chat app disappears

- Wrong today: when no vault is open (first run, or after the last vault locks) the window becomes the full-screen Vault Hub (`App.tsx:916`, `vaultStore.ts:443`, `:451`). Past chats, Needs you, Scheduled, Settings for chats and the account footer are all hidden. Chats are stored by the computer, not by a vault, so nothing requires this. Closing the last vault with build/vault-actions' Close vault gives a different result: the shell stays and the Vaults pane says "No vault is open." (`VaultList.tsx:64`, FEATURES.md Close vault). So the same "nothing open" state has two different screens depending on Lock or Close ([vaults-19](fit-check/vaults-19-after-lock-vault-menu-command.png), [settings-first-hub-after-onboarding](fit-check/settings-first-hub-after-onboarding.png)).
- Change: keep the chat shell always, and grow the in-shell "No vault is open" state that Close already uses into the Hub's content (recent vaults with Unlock, New Vault, Open Vault File, team vaults). Use it after Lock and at first run too. Saved chats stay readable; a new chat says no vault is open and offers to open one. Retire the full-screen Hub, or keep it only for the very first vault.
- Size M. Owner design call.

### 3. Settings that act on one vault pick the hidden front vault, and the backup switch is really for the whole computer

- Wrong today: Security (Quick Unlock, Automatic Unlock, "Encrypt secrets in all notes"), Backup, Sync and File > Export act on whichever vault was clicked last. Security never names it; Backup and Sync name it in a small line; Export says "Entire Vault" ([vaults-04](fit-check/vaults-04-settings-backup-front-lab.png), [vaults-06](fit-check/vaults-06-settings-security-front-lab.png), [vaults-10](fit-check/vaults-10-export-dialog-front-clinic.png)). Settings is a modal, so the user cannot change the front vault without closing it. After a cancelled unlock there is no front vault at all and Backup says "Unlock your vault" while two are open ([vaults-16](fit-check/vaults-16-front-none-settings-backup.png)). Worse, a real bug: turning local backup on or off "for Lab" writes one computer-wide setting (`electron/ipc/local-backup.ts:90-92`, `:112`; read for every vault at `vault-wiring.ts:95`), so every other vault starts or stops backing up at its next unlock.
- Change: store local backup on/off and folder per vault (clear fix, S to M). Group the per-vault pages under one "Vaults" heading in Settings with a vault picker at the top, and have the vault row menu's "Vault settings" open Settings on that vault. Split Security into "This computer" (auto-lock, which really locks every untrusted vault) and "Vault: <name>". Export gets the same vault picker Import already has.
- Size M. The backup bug is a clear fix; the layout is an owner design call.

### 4. Lock All, Close All Sessions, Sign Out and Quit stop chats with no warning

- Wrong today: the spec says locking a vault that chats use warns first, and Quit says what it will stop. The vault row's Lock and Close warn. File > Lock All Vaults and Cmd+Shift+L do not (`App.tsx:558` calls `lockVault()` with no `confirmVaultLock`). Lock All also clears every session, resets the layout and drops the window to the full-screen Hub (`vaultStore.ts:436`). Tools > Close All Sessions closes every session of every vault, chats' and outside agents' included, and clears the agent connection list (`state.ts:415`), so running chats lose their sessions with no pause note. File > Sign Out signs out with no confirm (`main.ts:513`, `App.tsx:756`), while the footer's Sign Out asks first. Cmd+Q, the Dock's Quit and File > Quit on Windows and Linux stop every running chat with no word; only the tray's Quit says "Stops 2 running chats" (`tray-menu.ts:31`).
- Change: one confirm for Lock All that lists the chats it pauses, using `vault_lock_chats_in_use` per vault, and stay in the chat shell afterwards (item 2). Limit Close All Sessions to sessions you opened, or confirm when a chat owns one. Reuse the footer's sign-out confirm for File > Sign Out. Confirm Quit with the tray's line (`quitLine`) when a chat or agent session is running, and only then.
- Size S. Clear fix.

### 5. The menus and shortcuts do not know chats exist

- Wrong today: see [menus and shortcuts](#menus-shortcuts-and-tray) below for the full list. In short: there is no New Chat menu item or shortcut, no way to show the Chats pane, Needs you, Open sessions, Scheduled or Knowledge from the menu, no next or previous chat, and the View menu holds only Home. Cmd+N is Quick Connect. Worse, the window's shortcuts do nothing while the cursor is in the chat's message box, the place people type most: `useKeyboardShortcuts.ts:141-147` skips every key pressed in a text box, so Cmd+B, Cmd+T, Cmd+N, Cmd+W, Ctrl+Tab and the split keys are dead there.
- Change: a Chat menu (or items in File and View): New Chat, Needs You, Show Chats pane, Show Vaults pane, Next and Previous chat, Scheduled chats, Knowledge. Make Cmd+N New Chat and move Quick Connect to Cmd+Shift+K. Let shortcuts with Cmd or Ctrl run even when a text box has focus.
- Size S. The key choices are an owner design call; adding the items is a clear fix.

### 6. Sessions do not belong to their chat on screen (now being built as build/chat-sessions)

- Wrong today: all sessions sit in one flat strip after Chat and Home: your own, each chat's, and outside agents'. Three tabs can all read "Terminal", cut to "Termi..." and "Ter..." ([surfaces-b13](fit-check/surfaces-b13-tab-strip-all-kinds-1440.png)). The owner shows only in a tooltip (`PaneTabBar.tsx`). The Open sessions list shows owners, but only inside the Vaults pane, so hiding that pane hides it. From a chat's row there to its tab takes two steps.
- Being built (build/chat-sessions, noted 2026-12-11 after this check started): Open sessions moves out of the Vaults pane and nests under each chat in the Chats list, with user-opened sessions in a small group at the top; one tab per chat with that chat's sessions as sub-tabs on the right; Take over inside the sub-tab, with Pop out. This replaces the smaller change this check first suggested (owner names on tabs and a "this chat's sessions" filter).
- Fit points for that build to settle:
  - Sessions no chat owns: outside agents' sessions (MCP, "self-declared" names) and terminal chats' sessions. Say where they nest. Recommended: an "Outside agents" group beside the user's group at the top, and a terminal chat's sessions under that terminal chat.
  - Sessions with no tab (an agent's web page or command run in the hidden session host): they still need a row under their chat, with what "Open" does for them.
  - Sessions opened in a rewound part stay live (D7) and must still show under their chat, not vanish with the hidden part.
  - Home and Knowledge are tabs today beside Chat. With one tab per chat, say where they live. Recommended: Home and Knowledge open in the middle as their own views from the account footer, not as tabs among chats.
  - Home's "Open now" card repeats this list; drop it (see item 1).
  - "Start a chat about db-01" from a manual session should make that session the new chat's first sub-tab, not leave it behind ([surfaces-c04](fit-check/surfaces-c04-after-start-chat-about-ssh-session-1440.png)).
  - Lock, Close All Sessions and Quit warnings (item 4) can then name the chats and sessions they stop from the same tree.
  - The narrow window's single rail: the nested sessions sit on the Chats view, so check they are reachable with the rail on Vaults and with the rail hidden.
  - The chat header already wraps to three rows when a session is beside it ([surfaces-22](fit-check/surfaces-22-take-over-split-1440.png)); sub-tabs on the right will squeeze it more. Land after or with build/chat-picker.
  - The "Agent" robot glyph on tabs and the "(self-declared)" suffix: reword to plain text in the new rows.
- Size L (being built). Fit points are owner design calls where marked "Recommended".

### 7. The Needs you count hides when the Chats pane is hidden

- Wrong today: the count lives only on the Needs you tab inside the chat list (`ChatList.tsx:146`). Hide the Chats pane, or put the narrow window's rail on Vaults, and nothing in the window shows that an agent is waiting. There is no dock or taskbar badge (no `setBadge` or `setOverlayIcon` anywhere). The in-window notice and the tray count help, but the tray is easy to miss on a Mac.
- Change: the count on the Show chats button, on the rail's Chats switch, and on the dock icon (macOS) and taskbar (Windows).
- Size S. Clear fix.

### 8. A Claude Code that is installed but not signed in fails only after you send

- Wrong today: the start check finds the program and lets the chat start. The first message then shows the raw "Not logged in · Please run /login" and "Claude could not finish this reply." ([settings-first-vault-no-chats-after-send](fit-check/settings-first-vault-no-chats-after-send.png)). The check skips sign-in on purpose (`provider-check.ts`, `findInstall`). Not installed and too old both get a clear notice with steps; not signed in does not.
- Change: map the not-signed-in error to the same notice in the empty chat ("Claude Code is not signed in. Run `claude` in a terminal and sign in.", with Check again), and check sign-in when the chat view opens if it is cheap.
- Size S to M. Clear fix.

### 9. First run still sells a remote connection manager

- Wrong today: the sign-in screen says "Remote Connection Manager" and "Unlimited MCP Tools" ([settings-first-auth](fit-check/settings-first-auth.png)). Onboarding opens with "Your all-in-one remote connection manager", reaches chats at step 6 of 9, and its "MCP Tools & CLI Agents" step plays a video of the removed agent panel ([settings-onboarding-05](fit-check/settings-onboarding-05.png)). The Welcome and Organize videos show the old single-sidebar app. The Team step says you "switch between" vaults. Local mode never gets onboarding or What's New (`App.tsx:271`, `:283` require a signed-in account). The 0.19.0 notes still promise a "moved to Claude Code" notice that was deleted with the panel, never say the side panel is gone, and miss the vault menu and auto-delete of old chats.
- Change: lead with chats and approvals, then vaults and sessions. Cut or merge the MCP step into "Outside agents". Re-record the videos on the new layout. Let local mode see onboarding (Pro steps hidden) and What's New. Fix the notes.
- Size S for text, M with the videos. Copy is an owner design call; the local-mode gate and the stale notes are clear fixes.

### 10. Settings is still shaped like the old app

- Wrong today: the tab named "AI" holds the main feature of the app. Start at login lives only in the tray menu (`tray-menu.ts:52`), which a Linux computer with no tray cannot reach (D13). Desktop notifications cannot be turned off (`electron/ipc/tray.ts:142`). There is no list of trusted vaults. "Phone app" and "Paired phones" are two tabs for one thing. The Terminal chats section holds "MCP Server Setup", which belongs to External agents. Paired phones in local mode shows a red error above a live "Pair your phone" button ([settings-tab-remotes-local](fit-check/settings-tab-remotes-local.png)).
- Change: rename AI to "Chats and agents" (keep the `ai/agent` link id). Order: General, Appearance, Chats and agents, Agent activity, Vaults (Security, Backup, Sync, with the picker from item 3), Sessions, Phone, Team, Account. Add Start at login and Notifications to General. Add a Trusted vaults list with "Stop trusting". Merge the two phone tabs. Move MCP setup under External agents. Give Paired phones a signed-out state.
- Size M in all. Names and order are an owner design call; the missing switches and the local-mode state are clear fixes.

---

## 2. Full list by area

### Menus, shortcuts and tray

Read from the menu template in `electron/main.ts` (about lines 440 to 620), the renderer shortcuts in `src/hooks/useKeyboardShortcuts.ts`, and `electron/services/tray/tray-menu.ts`, at `d4cdf81f`.

What the menus hold today:

- App menu (macOS): Settings (Cmd+,), Hide, Hide Others, Show All, Quit.
- File: New Vault, Open Vault... (Cmd+O), New Entry (Cmd+E), New Folder (Cmd+Shift+N), Export, Import (From Conduit Export, From Remote Desktop Manager), Lock All Vaults (Cmd+Shift+L), Sign Out, Settings (Cmd+,), Close Window.
- Edit: the standard items only.
- View: Home (Cmd+Shift+H). Nothing else.
- Tools: Password Generator (Cmd+G), SSH Key Generator, Close All Sessions.
- Window (macOS): Minimize, Zoom, Bring All to Front.
- Help: Conduit Help (F1), Getting Started, What's New, Submit a Bug, Submit Feedback.
- Shortcuts handled only in the window: Cmd+N Quick Connect, Cmd+T New Local Terminal, Cmd+W Close Tab, Ctrl+Tab and Ctrl+Shift+Tab next and previous tab, Cmd+B Show or Hide Vaults, F2 Rename, Delete, Cmd+\ and Cmd+Shift+\ split.
- Tray: Needs you and Working now rows, the open vault count, Show Conduit, New chat, Credential picker (Cmd+Shift+Space), Start at login, Quit with "Stops N running chats". This matches spec section 14.

Findings:

- Nothing for chats anywhere in the menus: no New Chat, no Needs You, no Show Chats pane, no next or previous chat, no Scheduled chats, no Knowledge, no Agent activity. The only chat shortcut is the tray's New chat. Top 10 item 5.
- Cmd+N is Quick Connect, shown on the Home button ([vaults-02](fit-check/vaults-02-home-front-work.png)) but in no menu. In a chat-first app Cmd+N should start a chat (owner question 6).
- Cmd+B shows or hides the Vaults pane; nothing shows or hides the Chats pane by key, and neither is in the View menu. Add View > Show Chats (Cmd+Shift+B or Cmd+0) and View > Show Vaults (Cmd+B) (S, clear fix).
- Window-only shortcuts (Quick Connect, New Local Terminal, Close Tab, the panes, split) are in no menu, so they cannot be found and do not show on Windows and Linux menu bars. Put each in the menu that fits (S, clear fix).
- Settings is listed twice on macOS (app menu and File). Keep the app menu one on macOS and the File one on Windows and Linux (S).
- File > Lock All Vaults skips the chat warning; Tools > Close All Sessions closes chats' sessions with no word; app menu Quit says nothing. Top 10 item 4.
- File > Export acts on the front vault and says "Entire Vault". Top 10 item 3.
- File > New Entry and New Folder act on the front vault but their dialogs say "Saving to: <vault>", so this is fine.
- Nothing in the File menu is ever disabled: with no vault open, New Entry, New Folder, Export and Lock All Vaults stay clickable. Disable what needs an open vault (S, clear fix).
- The Window menu lists no chats or sessions; fine for a one-window app. There is no dock menu on macOS (no `app.dock.setMenu`); New chat and Needs you there would match the tray (S, owner call).
- There is no command palette or quick switcher (no Cmd+K or Cmd+P handler; searched "palette", "CommandPalette", "quick switch"). A "go to any chat, vault entry or session" box would suit an app with many chats and vaults (M, owner call; not needed for 0.19.0).
- Desktop notifications open the window on the chat that asked (through the tray's show intent, `electron/ipc/tray.ts:91`); the notification can be turned off nowhere (top 10 item 10).
- Shortcuts are dead while typing in the chat box or any text field (`useKeyboardShortcuts.ts:141-147`). Top 10 item 5.
- Cmd+W has two owners on macOS: File's `role: 'close'` (hides the window to the tray) and the window's Close Tab. Which wins was not checked live. Change: one custom item that closes the tab, or hides the window when no tab is open (S, clear fix).
- Six keys are bound both in the menu and in the window (Cmd+E, Cmd+Shift+N, Cmd+G, Cmd+Shift+L, Cmd+Shift+H, Cmd+,). The repo's own `zoom-keys.ts` comment says a menu key can fire even when the page cancels it, so both may run; harmless except Lock All could run twice. Drop the window copies (S).
- The menu is built once (`main.ts:648`) and never rebuilt on state, which is why nothing is ever disabled.
- File > Sign Out has no confirm. Top 10 item 4.
- Dead wiring: F2 sends `conduit:rename-selected` and nothing listens; `conduit:credentials` has a listener in `App.tsx` but nothing sends it; `getShortcuts()` is unused, and there is no list of shortcuts in Help or Settings (S).
- The macOS app menu has no About Conduit or Check for Updates; both sit in Help. Move them to the app menu on macOS (S).
- The tray lists one row per waiting question, so a chat with three questions shows three rows with the same label. One row per chat with a count (S).
- Desktop notifications fire only when the window is hidden or not in front, so they never pull the user off what they are doing. There is no notice when a chat pauses (vault locked or taken by another device); add that one (S, owner call). The body can show up to 80 characters of a command on a locked screen; say so in the notifications setting once it exists.
- The tray's "Credential picker" (Cmd+Shift+Space) lists logins from the front vault only and shows an unlock screen when that vault is locked, even with others open (`CredentialPickerApp.tsx:31`, `:45-47`). Change: list logins from every open vault with the vault's name on each row (M, clear fix).

### The "front vault"

How it works today: the front vault is the vault last clicked or focused in the Vaults pane (`VaultList.tsx` `bringToFrontFrom`). `isUnlocked`, `vaultType` and `teamVaultId` in the window all follow it (`open-vault-list.ts` `singleVaultFields`), so with no front vault `isUnlocked` is false even when other vaults are open. The main process and MCP never use it: `vault-choice.ts` refuses a call that names no vault when several are open, as D2 says, and no fallback to a front vault was found in `electron/` or `mcp/src`.

- Home and its cards: front vault only, unnamed. Top 10 item 1.
- Knowledge: front vault only. The title says "articles that agents and you keep about this vault" and never names it; "Vault playbook" creates in the front vault ([surfaces-b03](fit-check/surfaces-b03-knowledge-front-is-clinic-1440.png), [surfaces-b05](fit-check/surfaces-b05-knowledge-front-is-personal-1440.png); `VaultKnowledgeView.tsx:19`, `:62`, `kbActions.ts`). Change: list every open vault's articles with a vault chip and filter (M, owner call), or at least name the vault (S, clear fix).
- Knowledge is reached only by an unlabelled clipboard icon in the Chats pane footer. Change: a tooltip and a label, or a View menu item (S).
- Security, Backup, Sync, Export: top 10 item 3.
- Local backup on/off and folder are one computer-wide setting under a per-vault page: top 10 item 3 (bug).
- After a cancelled unlock the front vault is "none": Home keeps the old vault's numbers and Backup and Sync say to unlock a vault while two are open ([vaults-15](fit-check/vaults-15-front-none-home.png), [vaults-16](fit-check/vaults-16-front-none-settings-backup.png)). Change: keep the last open vault in front after a cancelled unlock (S, clear fix).
- Sync banners (review needed, ownership, sync prompts) show only for the front vault (`SyncBanners.tsx`, `PersonalSyncIndicator.tsx`). A vault behind the front one may hide its own problem; not checked live. Change: a small marker in the vault's own section header (M, owner call).
- The credential picker (tray, Cmd+Shift+Space) reads only the front vault. See menus.
- Team settings tags only the front team vault "(active)" (`TeamSettingsTab.tsx:142`). Change: "(open)" on every open one (S, clear fix).
- Settings, General "Open at startup" shows a disabled "N vaults" when several open at start and sends the user to the Vault Hub, which only shows when every vault is locked (`StartupVaultSetting.tsx`). The Vaults pane never marks the startup vault; only the Hub has a "Startup" badge. Change: add "Open at startup" and "Stop opening at startup" to the vault row menu (the Hub's recent-vault menu already has them), a small "Startup" tag on the row, and fix the Settings text (S, clear fix).
- The vault row menu (from build/vault-actions) has no Trust, no per-vault Backup or Sync, no Export or Import into this vault. Change: add them once item 3's per-vault Settings exist (S).
- The window keeps one encrypted chat database slot for the old in-panel chat (`state.chatStoreVault`, `conduit-chat.db`). See "Leftovers" below.
- Fine: New Entry and New Folder say "Saving to: <vault>"; Import asks "Import into" with several open ([vaults-11](fit-check/vaults-11-import-dialog-three-open.png)); the footer says "N items in M vaults"; search covers every open vault and names skipped locked ones; locking one vault leaves the others open; the ownership banner's "Close vault" closes only its own vault.

### Shell, Home and tabs

- The app lands on Home, not Chat, and Home's welcome never mentions chats: top 10 item 1.
- Two blue primary buttons compete on first launch: "New chat" on the left and "New Entry" in the middle ([surfaces-01](fit-check/surfaces-01-shell-first-launch-one-empty-vault-1440.png)). Item 1 fixes it.
- There is one Chat tab (`__chat__`) for every chat; picking a chat in the list swaps its content, and the chat's name shows only inside the tab. build/chat-sessions changes this to one tab per chat (top 10 item 6).
- Session tabs and owners: top 10 item 6.
- The Open sessions list has no cap or scroll and pushes the vault tree down about 20px per session (`OpenSessionsList.tsx:56`). Moot once build/chat-sessions moves it under the chats; a chat with many sessions will need the same cap there.
- The owner label "conduit-verify (self-declared)" cuts the agent's name to "conduit-verify (..." in the list, and the agent bar says "conduit-verify (self-declared) is driving Local Shell". "Self-declared" is jargon. Change: show the name, with "named by the program itself" in the tooltip (S, clear fix).
- The Open sessions list lives only in the Vaults pane, so hiding that pane hides the only list of agent sessions that have no tab. Covered by build/chat-sessions.
- In the narrow window, a vault name wraps mid-word in the rail header ("Persona / l", [surfaces-b18](fit-check/surfaces-b18-narrow-default-1024.png)). Change: wrap at spaces only, then cut (S, clear fix).
- With the rail hidden in a narrow window, Settings, Knowledge and Sign Out are reachable only by Cmd+, or the menu ([surfaces-b22](fit-check/surfaces-b22-narrow-rail-hidden-1024.png)). Acceptable once the menu items in item 5 exist.
- The chat list shows a "Scheduled chats" group in the list and a "Scheduled" row in the footer at the same time ([surfaces-b13](fit-check/surfaces-b13-tab-strip-all-kinds-1440.png)). Check that both are wanted (S).

### Chats, Scheduled chats and sessions

- Scheduled runs are not tied to their schedule. Clicking a schedule opens "Change scheduled chat", not its runs (`ScheduledChats.tsx:96`). A run lands in Today titled with the instruction text, marked only by a small clock icon (`ChatRow.tsx:90`). Change: the schedule's name on its run rows, and a Runs list or filter on the schedule (M, owner call).
- Run now did not open the run: 8 seconds later the window was still on an empty new chat while the run sat in the list ([surfaces-b06](fit-check/surfaces-b06-scheduled-after-run-now-8s-1440.png)). Likely cause, not proven: `openChat` falls back to an empty chat when the run has no saved record yet (`chatStore.ts:339`). Change: open the run once it exists (S, clear fix once proven).
- "Start a chat about db-01" from a manual session moves the whole window to the Chat tab and leaves the session behind ([surfaces-c04](fit-check/surfaces-c04-after-start-chat-about-ssh-session-1440.png)). The spec says a chat can stay beside a full session tab, and `openBesideChat` exists. Change: with build/chat-sessions, the session becomes the new chat's first sub-tab (top 10 item 6).
- "Start a chat about this asset" is on the entry's right-click menu and on the bar over SSH, RDP, VNC and web sessions. It is missing from the entry info page, the session tab's right-click menu and the Open sessions rows. Change: add it to the entry info header first (S, clear fix).
- Take over shrinks the chat to about 430px beside the session and its header wraps to three rows ([surfaces-22](fit-check/surfaces-22-take-over-split-1440.png)). build/chat-picker moves most header controls into the message box, which should fix this; check after it lands.
- Make sure build/chat-picker keeps "Continue in Codex" (the summary hand-off, `ChatView.tsx:157-165`) reachable if the header icon goes.
- Fine, seen live: Working now, Needs you with its count, pinned, archived, search inside chats, the Needs you card's "Open to answer" for always-ask, Take over and Hand back, the entry menu's "Start a Chat About This Entry" with its "About web-01 in Personal" chip.

### Settings

Tab by tab, against the chat-first app. Screenshots: `settings-tab-*.png`.

- General: Open at startup, Updates. Missing Start at login and Notifications (top 10 item 10). The several-startup-vaults text points at the Hub (see "front vault").
- Appearance: fine.
- Security: mixes this-computer and one-vault settings without naming the vault (top 10 item 3). "Lock the vault when idle" really locks every untrusted vault and leaves trusted ones open (`vault-locks.ts` `lockWhenAway`); say so. With a team vault in front, Quick Unlock says "personal vaults only" even when a personal vault is open.
- Sessions (Terminal, SSH, RDP, VNC, Web): fine. The VNC page is empty.
- AI: holds Providers, Chats, External agents and Terminal chats. Name and order: top 10 item 10. "MCP Server Setup" sits under Terminal chats but is for outside agents. "Agent terminal font size" should read "Terminal chat font size" now that the panel is gone. `ProviderStatusList.tsx:76` draws a stray top border. The supported versions and API key help (D4, D10) are inside a collapsed "Details"; fine, but easy to miss.
- New-chat default approval mode: works as "last used" (AR5, `electron/ipc/chats.ts:152`); a fresh install shows Ask for changes. No setting needed.
- build/chat-picker adds default model and effort to this tab. Not merged yet.
- Agent activity: present (D1), but the chat is recorded (`chat_id`) and never shown, and there is no chat filter (`AgentActivityTab.tsx` `whereLabel`). Change: show the chat's title and add a chat filter (S, clear fix).
- Backup, Sync: one vault, picked silently (top 10 item 3).
- Phone app and Paired phones: merge (top 10 item 10). Local mode shows a red error over a live Pair button (`RemotesTab.tsx:96`).
- On Free after a plan ends, Paired phones says pairing is part of Pro and Team but lists the phones as if they work. The spec says pairings are kept and work again on renewal. Add that line (S, clear fix).
- Team: fine; the Agents section sits after the team card.
- Account: fine.
- Missing: a Trusted vaults list (top 10 item 10).

### First run, onboarding and What's New

- First-run story: top 10 item 9.
- First run with no vault: the full-screen Hub (top 10 item 2).
- A vault open with no chats: Home is the open tab and says "create your first entry" (top 10 item 1).
- No provider installed and provider too old: clear notices with steps ([settings-noprovider-new-chat](fit-check/settings-noprovider-new-chat.png), [settings-tooold-new-chat](fit-check/settings-tooold-new-chat.png)). Pressing Send with no provider does nothing, with no word; add the reason under the box (S).
- Installed but not signed in: top 10 item 8.
- What's New: 0.19.0 shows the right picture when opened by hand ([settings-whats-new](fit-check/settings-whats-new.png)). A beta never opens it by itself (no beta entry in the manifest, as `docs/BETA_CHANNEL.md` intends). The final 0.19.0 fetches the manifest and picture from `main`, so both must be merged to `main` before the release.
- The onboarding steps with no video show an icon; fine.
- Toasts that act on a vault without naming it: "Vault locked on this device." (`useSyncEvents.ts:47`; its sibling at line 60 names the vault) and "Vault password changed successfully" (`ChangePasswordDialog.tsx:50`). Name the vault (S, clear fix).
- Pro features on Free use two rules: the Scheduled group shows an "Upgrade" button that opens pricing (`ScheduledChats.tsx:23-32`), while UI_PASS says "no buy link" for Pro features on Free (borrowed from D18, which is about the App Store). Pick one rule for the desktop (owner question 8).
- Trust that ends by itself (30 days unused, a password change elsewhere, a team admin turning it off) ends silently: the badge goes back to "Agents ask first" and phone or scheduled runs later wait on an unlock (`vault-trust-rules.ts` `reviewTrust`). Change: one notice per vault saying why (S, owner call).

### Leftovers and dead code

Checked again at `d4cdf81f`, after the side panel removal (which deleted `ChatPanel`, `agentPaneStore`, most of `aiStore`, the removed-agent notice and Cmd+Shift+A).

- The "+" new tab menu still has an "Agent Directory" group (Claude, Codex) that opens a plain shell in the agent's folder (`PaneTabBar.tsx:72-76`, `:135-139`). A program started there is an outside agent, so it needs "Allow external agents" on. Terminal chats replace it. Change: remove it (S, clear fix). With it goes the only reader of `cli_agents_enabled` in the window (`tierStore.ts:124`); the server default for that key is `false` (`tier-capabilities.ts:42`), so a missing profile hides the group today.
- The old encrypted chat database is still created and unlocked on every personal vault unlock, re-keyed on password change and locked with its vault, though no code reads or writes its tables (`electron/services/chat/chat-store.ts`, `state.ts:145`, `:214`, `vault-wiring.ts:173`, `vault-manage.ts:152`, `sync-password.ts:24`, `vault-lock-flow.ts`). It also keeps a single-vault slot (`chatStoreVault`) that `no-single-vault.test.ts` does not catch. Change: remove the code; delete old `conduit-chat.db` files a release later (M, clear fix; the file deletion is owner question 9).
- `electron/services/ai/provider.ts` (the retired built-in assistant) and `src/lib/constants.ts`: no importer found (grep for `ai/provider'` and `lib/constants'`). Remove (S).
- Settings keys `ai_mode` and `cli_agent` are written with defaults and never read (`electron/ipc/settings.ts:75-76`, `:145-146`, `SettingsDialog.tsx:76-77`, `SettingsHelpers.tsx:10-11`). Remove (S).
- `aiStore.ts` now holds only the plan capabilities and duplicates `tierStore.ts`. Fold it into `tierStore` (S).
- IPC handlers with no window caller (grep over `src`, `electron`, `mcp/src`, `scripts`): `ai_get_mcp_path`, `engine_list_sessions`, `terminal_list`, `terminal_read_buffer`, `terminal_is_connected`, the `web_session_*` read handlers (used only by `scripts/verify`), plus older ones unrelated to the rework (`auth_mfa_status`, `vault_lock_acquire`, `vault_network_lock_*`, `startup_vault_get` and others). Some were not re-checked after the panel removal. Prune the rework ones; leave the rest for a separate cleanup.
- Fine: the six removed terminal agents have no live code (only the name map for the one-time notice); MCP daily quota leftovers are on purpose; no pop-out window code is left.

### Docs

- `docs/FEATURES.md` was mostly brought up to date by the panel removal and build/vault-actions (the Vault Management section now describes the row menu and Close vault). Still stale at the tip: Open sessions says "Manual" where the list says "You" (line 927); tabs "down to a 78px minimum", now 128px (953); the "CLI Agent Terminals" heading (577) for what are now terminal chats; `cli_agents_enabled` "all tiers" (around 597) while the server default is off (`tier-capabilities.ts:42`). Missing: chat-picker once merged, and that Quit warns only from the tray.
- `README.md`: "120-second auto-deny timeout for unattended prompts" (line 145; nothing times out now), the "Agent chat panel" picture (156), "one vault" (35), and the MCP quick start never says "Allow external agents" is off by default.
- `CLAUDE.md`: lists `mcp/src/audit.ts` (gone), and its project tree has no `src/components/chat`, `chat-list`, `vault-panel` or `electron/services/{chats,pairing,remote,relay,scheduled,tray,action-log,secure-store}`.
- `docs/AUTO_UNLOCK.md` points at `Sidebar.tsx` (gone) and says "at most one vault per computer" (754) above a later section that allows several. `docs/DASHBOARD.md` and `docs/RDP_GATEWAY.md:81` say "active vault". `docs/VISUAL_REDESIGN.md` describes the AI panel throughout; mark it historical.

---

## 3. Plan items marked done that are not reachable or not finished

| Spec promise | What is built | Gap |
|---|---|---|
| Section 14: "Quit says what it will stop." | Tray menu Quit only (`tray-menu.ts:31`) | Cmd+Q and the app menu's Quit say nothing (`main.ts:997`). |
| Section 7: "Locking a vault that chats are using shows a warning first." | Vault row Lock and Close | File > Lock All Vaults and Cmd+Shift+L skip it (`App.tsx:558`). |
| Section 3: "Needs you ... shows a count." Section 14: the tray shows a count. | Count in the chat list and the tray | Hidden when the Chats pane is hidden or the rail is on Vaults; no dock or taskbar badge. |
| Section 2: an "Open sessions" list shows every live session and who owns it. | In the Vaults pane | Hidden with the Vaults pane; build/chat-sessions moves it under the chats. Label says "You" where the spec says "Manual" (a recorded UI call; FEATURES.md still says Manual). |
| Section 2: "Start a chat about this asset" on manual sessions and on assets. | Entry right-click menu; bar over SSH, RDP, VNC, web sessions | Not on the entry info page, the session tab menu or a local shell; from a session it moves the user away instead of opening beside. |
| Section 14 and D13: start at login, matched on every system. | Tray menu only | No Settings switch; a Linux computer with no tray cannot reach it. |
| D1: the agent activity log records the chat. | Recorded | Not shown and not filterable on the Agent activity screen. |
| Section 18: when a paid plan ends, pairings are kept and work again on renewal. | Paired phones shows a plan note | Does not say the pairings are kept. |
| Section 11: runs show up as normal chats, scheduled chats sit in their own group. | Both | A run is not linked to its schedule beyond a small icon; Run now did not open the run (not proven). |
| D4: Settings, AI shows each program's version against the tested one. | Present | Inside a collapsed "Details"; reachable but easy to miss. |

Everything else in spec sections 2 to 14 and 18 that touches the desktop has a working entry point: chat list groups, pin and archive, rewind with hidden parts and D7's Open in tab and Close, terminal chats with "Open as a normal chat" and the "What is different?" strip, the paused chat's Unlock and "Trust it instead", search naming skipped locked vaults, the external agents refusal naming where to turn the switch on, the one-time update notice, the "Ran late" note, plan gates, the paired phones list with last used time, notification actions, the 30-minute idle close, "Delete old chats" and "Delete screenshots now". No chat, trust, pairing or schedule UI is behind a dev flag.

---

## 4. Questions only the owner can answer

1. **What is Home for now?** Options: keep it as is; slim it to cross-vault cards with the vault named and open the app on Chat; fold it into the empty chat view and remove the tab. Recommended: slim it and open on Chat now; fold it later if the empty chat view with a "recent assets" row covers it.
2. **With no vault open, show the chat shell or the full-screen Vault Hub?** Recommended: the shell, with the Hub's content in the Vaults pane. Chats do not depend on a vault, and a locked app should still show past chats and Needs you.
3. **Per-vault settings: a vault picker in Settings, or a per-vault settings page from the vault menu?** Recommended: both, as one thing: a "Vaults" group in Settings with a picker at the top, and the vault menu's "Vault settings" opens it on that vault.
4. **Where do sessions no chat owns go, now that build/chat-sessions nests sessions under chats?** Outside agents' sessions and Home and Knowledge tabs have no chat. Recommended: an "Outside agents" group beside "Opened by you" at the top of the Chats list, and Home and Knowledge as views from the account footer rather than tabs. (This replaces the earlier question about one tab per chat, which is now being built.)
5. **Should Cmd+Q ask before quitting when chats or agent sessions are running?** Recommended: yes, only when something is running, with the same line the tray shows.
6. **Shortcuts: should Cmd+N become New chat?** Recommended: yes, with Quick Connect on Cmd+Shift+K. Keep Cmd+K free for a later "go to any chat, session or entry" switcher.
7. **Rename Settings, AI to "Chats and agents" and group Security, Backup and Sync under "Vaults"?** Recommended: yes, keeping the link ids.
8. **Pro features on Free on the desktop: an Upgrade link or not?** Today the Scheduled group has one and other places follow "no buy link". Recommended: allow one quiet "See plans" link on the desktop everywhere (the App Store rule in D18 is about the phone), and keep none on iOS.
9. **Old `conduit-chat.db` files from the retired panel chat: delete them from disk?** Recommended: stop creating and unlocking them now, delete existing files one release later.
10. **Tell the user when trust ends by itself?** Recommended: yes, one notice per vault with the reason.
11. **Should local mode (no account) get onboarding and What's New?** Recommended: yes, with the Pro and Team steps hidden.
12. **Should Close All Sessions close only sessions you opened?** Recommended: yes; chats and outside agents keep theirs.
13. **After Lock All, stay in the chat shell or go to the Vault Hub?** Recommended: stay in the shell with every vault as a locked row (ties to question 2).
