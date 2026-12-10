# UX review: vaults, entries and sessions

Review of the Vaults panel, the vault hub, entries and their editors, search, "Start a chat about this asset", tabs, Open sessions and the vault lock warning. Branch `build/ux-review-vaults`, made from `advenimus/headless-remote` at 59aa1858. Review only: no app code was changed.

## How it was done

- Real app, driven by the live harness (`scripts/verify/ux-review/`, built on `launchDevice`, `signIn`, `createVault`, the window capture helpers). Provider stand-ins on, so no real Claude Code or Codex ran.
- Four passes: light and dark, at 1440x900 and 1024x700. A Team test user, so one personal vault ("Northwind Infrastructure") and one team vault ("Northwind Shared Operations") were open together.
- Test data has long names on purpose: a folder called "Customers and Managed Service Clients", an entry called "Contoso Pharmaceuticals International Domain Administrator Break-Glass Account", and an SSH entry with an 80 character host name.
- Screenshots sit beside this file, named `vaults-vNN-<what>-<mode>-<width>.png`. Pixel sizes are CSS pixels.

Not covered, so no claim is made about them: drag and drop to move entries, RDP and VNC sessions (a web page inside a session is a native view and does not show in a page screenshot), screen readers, Windows and Linux. Contrast was measured with the page's own computed colours, in dark mode only.

## Counts

| Severity | Count | Ids |
|---|---|---|
| broken | 2 | V1, V2 |
| confusing | 11 | V3 to V13 |
| rough | 7 | V14 to V20 |
| polish | 8 | V21 to V28 |
| Total | 28 | |

Severity words: broken means a control or action cannot be reached or used; confusing means a first-time user will guess wrong; rough means it works but looks or reads unfinished; polish means small.

## Top 10

1. V1 broken: one long name makes the Vaults panel scroll sideways and pushes each vault's Lock, Unlock, Trusted and Team controls out of sight.
2. V2 broken: the vault tree cannot be used from the keyboard at all.
3. V3 confusing: "Start a chat about this asset" gives the chat every open vault, team vault included, not just the asset's vault.
4. V4 confusing: with two vaults open the header buttons, footer icons and Settings pages act on the front vault and never say which.
5. V5 confusing: tab names are cut to "we…", "d…" or one letter, and state is shown by a coloured dot only.
6. V6 confusing: one session has three names (tab, Open sessions list, session bar), plus the word "Manual".
7. V7 confusing: the vault menu ignores Escape and arrow keys, and says "Lock Current Vault" with two vaults open.
8. V12 confusing: at 1024 wide the chat's model picker shows only a chevron; at 1440 other header chips are cut to "Sig…".
9. V9 confusing: the entry type picker shows only SSH, RDP, VNC and RD Gateway, though a plain-words description exists in code.
10. V16 rough: in dark mode the Trusted badge is 2.94 to 1 contrast and input borders are 1.31 to 1.

## Findings, worst first

### V1. Long names push each vault's controls off screen

- Severity: broken
- Screen: Vaults panel, every vault section (light and dark, both sizes)
- What is wrong: The panel's list is wider than the panel as soon as one row is long. In the test vault it is 620 px inside a 287 px panel. The list then scrolls sideways, but the scroll bar hides itself, so nothing hints at it. The vault header (Team badge, "Not trusted" or "Trusted", Lock or Unlock) sits at the far right of that wide row, so it leaves the screen. Results seen:
  - After trusting a vault the "Trusted" badge is not on screen, so the click gives no feedback.
  - A locked team vault shows a grey name and no Unlock button.
  - With two vaults open the team vault has no visible Lock or Team badge.
  - Tree rows and search results are cut off at the panel edge with no ellipsis ("Customers and Managed Service Clien").
  - The vault name wraps to two lines when the list is at rest and to one line once it is scrolled, so the header jumps.
- Cause (read in code): `src/components/layout/VaultPanel.tsx:315-317` gives the list `overflow-x-auto` and wraps it in `min-w-fit`. The row label in `src/components/entries/EntryTree.tsx` (the `<span className="flex items-center gap-1.5">` near line 1043) has no `min-w-0` or `truncate`.
- Screenshots:
  - ![long names widen the list](vaults-v01-tree-header-pushed-off-light-1440.png)
  - ![Trusted badge not visible after trusting](vaults-v01-trusted-badge-not-visible-light-1440.png)
  - ![team vault header has no Lock or Team badge in view](vaults-v01-two-vaults-team-header-light-1440.png)
  - ![locked team vault, no Unlock in view](vaults-v01-locked-team-vault-no-unlock-light-1440.png)
  - ![after scrolling right the controls are far from their names](vaults-v01-scrolled-right-light-1440.png)
  - ![same at 1024 wide](vaults-v01-small-rail-light-1024.png)
  - ![same in dark mode](vaults-v01-two-vaults-dark-1440.png)
- Suggested fix: Drop `overflow-x-auto` and `min-w-fit` from the tree container. Follow the design system's `TreeRow` (`src/components/ui/TreeRow.tsx`): `min-w-0 flex-1 truncate` on the label, plus `title={node.name}` so the full name shows on hover. Keep the vault header's right group `shrink-0`, as it is now. Add a test with a 60 character folder name that checks the Lock button stays inside the panel.

### V2. The vault tree cannot be used from the keyboard

- Severity: broken
- Screen: Vaults panel tree
- What is wrong: Tab from the search box stops on the vault header, "Not trusted", Lock, then every folder arrow, then the second vault, the sync icon and the footer. It never stops on an entry or a folder row. So an entry cannot be opened, renamed, favourited or deleted without a mouse. The rows are plain draggable `div`s with no `tabindex`, no `role="treeitem"` and no arrow key handling. The folder arrows are all named just "Collapse" or "Expand", so a screen reader user cannot tell which folder.
- Cause (read in code): `EntryTree.tsx` draws its own rows. The design system already has `TreeRow` (`src/components/ui/TreeRow.tsx`), described as a `role="treeitem"` row with roving tabindex, but the tree does not use it.
- Screenshot: ![Tab order stops on arrows, not rows](vaults-v02-keyboard-tab-stops-light-1440.png)
- Suggested fix: Move `EntryTree` rows onto `TreeRow` and add the roving tabindex and arrow keys its comment says "belong to the tree" (Up and Down move, Right and Left open and close, Enter opens, F2 renames, Delete deletes). Give each arrow an `aria-label` that names the folder ("Collapse Production"). Add Space or Enter on a row as the keyboard route to the menu items that are mouse-only today (V11).

### V3. "Start a chat about this asset" lets the chat reach every open vault

- Severity: confusing
- Screen: right-click an entry, "Start a Chat About This Asset"
- What is wrong: The new chat opens with a chip "About web-01 in Northwind Infrastructure", but "Can reach" is "All open vaults" with both the personal and the team vault ticked, and it also says it includes vaults opened later. A user who clicked on one server did not ask to give an agent the team vault. The chat view also shows the same choices twice: Claude, model, mode and "Can reach" in the header, and Claude or Codex plus "Can reach" again in the empty state.
- Screenshot: ![asset chat defaults to all vaults](vaults-v03-asset-chat-reach-light-1440.png)
- Suggested fix: When a chat starts from an asset, default reach to that asset's vault only (the chip already names it), with "All open vaults" one tick away. Show the choice once: keep the header, drop the empty-state copy, or the reverse.

### V4. Two vaults open: the panel never says which vault an action or indicator is for

- Severity: confusing
- Screen: Vaults panel header and footer, Settings > Backup, Settings > Sync, new entry and folder dialogs
- What is wrong: One search box, one set of header buttons (favourites, New Entry, New Folder) and one footer serve every vault, but they act on the "front" vault. Only a thin blue bar and a bold name show which one is in front. The footer's cloud and people icons have no text and describe the front vault only; they change when the front vault changes. "18 items" counts both vaults. Settings > Backup says "5 backups across 1 vault" and Settings > Sync says "This vault", neither names it. The "Saving to:" line in the entry dialog does name it, which is the only place a user learns where New Entry will write.
- Screenshot: ![Backup page does not name the vault](vaults-v04-footer-and-backup-page-light-1440.png)
- Suggested fix: Name the vault wherever a global control acts on one: the dialog titles in Settings ("Backup: Northwind Infrastructure"), and a tooltip or short label on the footer icons ("Northwind Infrastructure: synced"). Longer term, move the sync, cloud and backup state into each vault's own section header, where the Lock and Trusted controls already live.

### V5. Tab names are unreadable and state is only a coloured dot

- Severity: confusing
- Screen: tab strip with five or more sessions
- What is wrong: Six tabs at 1440 wide show "we…", "d…", "Intranet S…", "Run…", "Ter…". At 1024 wide they show "w", one icon with no letter, "Intr…", "R.", "T.". The only state is a red or green dot, with no text or shape, so it fails for colour blind users and says nothing about what red means. Reaching the full name needs a hover.
- Screenshots:
  - ![1440 wide](vaults-v05-tab-strip-light-1440.png)
  - ![1024 wide](vaults-v05-tab-strip-light-1024.png)
- Suggested fix: Let tabs shrink to a minimum (about 72 px) and move the rest into an overflow menu at the right of the strip. Keep the full name in the tooltip. Show state with a shape as well as a colour (a small plug or warning icon for "disconnected") and a tooltip such as "Disconnected: connection refused".

### V6. One session has three names, and the word "Manual"

- Severity: confusing
- Screen: Open sessions list, session info bar, tab
- What is wrong: A web entry called "Intranet Status" is a tab named "Intranet Status", a row named "Web 127.0.0.1" in Open sessions, and "Web 127.0.0.1" in the session bar, whose button reads "Start a chat about Web 127.0.0.1". The local shell is "Terminal" in the tab and "Local Shell" in the list. The list and bar call every session started by hand "Manual" and "Manual session, opened by you." A first-time user does not know what "Manual" is set against.
- Screenshots:
  - ![Open sessions list](vaults-v06-open-sessions-names-light-1440.png)
  - ![session bar](vaults-v06-web-session-bar-light-1440.png)
- Suggested fix: Use the entry's name for the tab, the list row, the bar and the chat button (fall back to host only when there is no entry). Replace "Manual" with "You" and the bar text with "Opened by you" so it reads next to "Opened by <agent>" and "Opened by the chat ...".

### V7. The vault menu is mouse only, and its wording is vague with two vaults

- Severity: confusing
- Screen: Vaults panel header, "Open or create a vault" menu
- What is wrong: Opened with the mouse, Escape does not close it and the arrow keys do nothing; focus stays on the button. Only a mouse press outside closes it. Wording: "Lock Current Vault" with two vaults open does not say which; "Switch Vault..." sits beside it; the front vault shows a check mark while the other vault shows the word "Open"; the team vault has an unexplained "1" (probably the member count) and its name is cut to "Northwind Shared Ope...".
- Cause (read in code): `VaultSwitcherMenu` is hand built (`role="menuitem"` only). `src/components/ui/Popover.tsx` already closes on Escape through `useLayer`, and `ui/Menu.tsx` handles arrow keys.
- Screenshot: ![vault menu](vaults-v07-vault-menu-light-1440.png)
- Suggested fix: Rebuild the menu on `ui/Popover` and `ui/Menu`. Rename the action "Lock <front vault name>" and drop "Switch Vault..." if it only repeats the list. Mark open vaults the same way in both groups, and label the count ("1 member").

### V8. A "Team" bar above the search box that names nothing

- Severity: confusing
- Screen: Vaults panel, when the front vault is a team vault
- What is wrong: A blue strip shows a dot, the word "Team" and a gear. It does not name the team or the vault, the dot's meaning (sync state) is in a tooltip only, and the gear opens the team vault's settings (members, permissions, activity). It sits above the search box, outside any vault section, and repeats the "Team" badge the section header already carries. With two vaults open it applies to whichever is in front. Right-clicking a vault's own header offers only New Entry and New Folder, so a vault section has no menu of its own for settings, backups or trust.
- Screenshot: ![Team bar](vaults-v08-team-bar-light-1440.png)
- Suggested fix: Remove the bar and put "Vault settings" in the team vault's own section header, or in a right-click menu on that header, next to Lock. Show sync state as text ("Synced") in the vault's section.

### V9. The entry type picker uses acronyms and hides its own descriptions

- Severity: confusing
- Screen: New Entry, type step
- What is wrong: Tiles read SSH, RDP, VNC, Web, RD Gateway, Document, Command, Password, SSH Key. The code has a plain description for each ("Terminal", "Remote Desktop", "Screen Share", "Run As User", "Username & password") but the picker does not show it. "Command" under "Automation" says nothing about what it does. A first-time user who wants "a remote desktop" has to know it is RDP.
- Cause (read in code): `TypeOption.description` in `src/components/entries/EntryTypeStep.tsx` is defined and not drawn.
- Screenshot: ![type picker](vaults-v09-type-picker-light-1440.png)
- Suggested fix: Draw the description under each tile label in the muted text style, and put the plain-words name first on the connection tiles ("Remote desktop (RDP)"). Say in the Command tile what it runs.

### V10. The Home counts do not add up

- Severity: confusing
- Screen: Home dashboard
- What is wrong: The heading says "9 entries · 2 credentials · 5 folders". The panel footer says "14 items". The Overview tiles show 3 SSH, 1 RDP, 1 VNC and 1 Web, which is 6 of the 9 entries: the Runbook document and the two credentials have no tile although the tile code has entries for them. The heading also reads as if credentials are separate from entries.
- Screenshot: ![Home counts](vaults-v10-home-counts-light-1440.png)
- Suggested fix: Pick one definition and use it in all three places (the footer's 14 is entries plus folders). Show a tile for every type that has entries, or say "6 connections" in the heading.

### V11. Moving an entry is drag only, and the menus hide it

- Severity: confusing
- Screen: right-click menus on a folder, an entry, a vault header
- What is wrong: Neither the entry menu (Open Session, Open With, Start a Chat About This Asset, View Info, Edit, three Copy items, Auto-type, Favorite, Rename, Duplicate, Add Knowledge Article, New in This Folder, Delete) nor the folder menu has "Move to...". The only way is dragging a row, which is also impossible from the keyboard (V2). The entry menu has 15 items in five groups split by lines, none labelled. (Drag and drop itself was not driven in this review.)
- Screenshots:
  - ![folder menu](vaults-v11-folder-menu-light-1440.png)
  - ![entry menu](vaults-v11-entry-menu-light-1440.png)
- Suggested fix: Add "Move to..." (a folder picker, in the style of the credential picker) to the entry and folder menus. Keep the drag.

### V12. Chat header chips collapse or are cut off

- Severity: confusing
- Screen: Chat tab header once a chat has started
- What is wrong: At 1024 wide the model picker shows only a chevron; its label is gone, so the user cannot tell which model the chat uses. At 1440 wide the model and mode show, but the chip after "Can reach" is cut to "Sig…" and the "+" at the right edge is half hidden. The header also names the chat "Chat" while the chat list names it after the first message.
- Screenshots:
  - ![1440 wide, light](vaults-v12-chat-header-light-1440.png)
  - ![1024 wide, light](vaults-v12-chat-header-light-1024.png)
- Suggested fix: Let the header wrap, or move "Can reach" and the model into one "Chat settings" button when the pane is narrow. Never let a control render with no label: give the model select a `min-w` that fits its shortest label.

### V13. Settings > Sync is a status page with Save and Cancel

- Severity: confusing
- Screen: Settings > Sync (reached by clicking the footer sync icon)
- What is wrong: The page holds a status ("Up to date"), a "Sync now" button, three tool buttons and a device list. Nothing on it is a setting to save, yet the dialog footer says Cancel and Save, and "Sync now" acts at once. Users cannot tell whether Cancel undoes it. The Backup page has the same mix: switches next to actions ("Back Up Now", "Delete Cloud Backup") and Save.
- Screenshot: ![Sync page](vaults-v13-sync-page-save-cancel-light-1440.png)
- Suggested fix: On pages with no form fields, replace the footer with a single "Done". On Backup, apply the switches at once (as on Sync) or say "Applies when you press Save" beside them.

### V14. Dialog title says "Edit CREDENTIAL Entry"

- Severity: rough
- Screen: New and Edit entry dialogs
- What is wrong: Titles are "Edit CREDENTIAL Entry", "Edit SSH Entry", "Edit WEB Entry" but "Edit Document Entry". The password type is "Password" in the picker but "Credential" in the dialog sidebar and title. The type is shouted in capitals.
- Cause (read in code): `src/components/entries/EntryDialog.tsx:400-401` falls back to `entryType?.toUpperCase()` for any type without a hand-written label.
- Screenshot: ![credential editor title](vaults-v14-credential-editor-title-light-1440.png)
- Suggested fix: Add labels for credential, web, ssh, rdp and vnc to the map there ("Edit password", "Edit web page"), sentence case, and use the picker's names everywhere.

### V15. Create stays disabled with no reason, and the placeholder is wrong

- Severity: rough
- Screen: New entry dialog
- What is wrong: With the name empty the Create button is pale and does nothing, and no message says that a name is needed. The Name placeholder is "Production Server" even on a password entry.
- Cause (read in code): `EntryDialog.tsx:615` disables the button on `!name.trim()`. `namePlaceholder` in `tabs/GeneralTab.tsx:94-99` has cases for gateway, web and document only, so a password or SSH key entry falls back to "Production Server".
- Screenshot: ![disabled Create](vaults-v15-disabled-create-light-1440.png)
- Suggested fix: Keep the button enabled and show "Enter a name" under the field on submit, or give the disabled button a tooltip with the reason. Add placeholders for password and SSH key entries ("Domain admin login").

### V16. Dark mode: the Trusted badge and field borders are too faint

- Severity: rough
- Screen: Vaults panel (Trusted badge), all dialogs (fields)
- What is wrong: Measured from the page's computed colours in dark mode:
  - The "Trusted" badge text is `rgb(3, 105, 161)` on the dark panel: 2.94 to 1, below the 4.5 to 1 minimum for small text. It uses the light-mode accent; `--c-accent-text` (#38bdf8) exists for exactly this.
  - Text and number fields have a 1px border at 1.31 to 1 against the dialog, and a fill at 1.08 to 1, so on a dark dialog a field is hard to see (below the 3 to 1 guideline for controls).
  - Small grey labels such as "Action" on the chat question card are 4.21 to 1.
  - A scan of Home and the panel found no other text under 4.5 to 1; dark mode is otherwise sound. Light mode was not measured.
- Cause (read in code): `src/components/vault-panel/VaultSection.tsx:55` uses `text-accent` and `border-accent`.
- Screenshot: ![dark editor fields](vaults-v16-dark-editor-inputs-dark-1440.png)
- Suggested fix: `text-accent-text` on the badge. Raise the input border token one step in dark.

### V17. Em dashes in screen text

- Severity: rough
- Screen: several (seen here on the session error screen)
- What is wrong: The app's own rule is no em dashes in UI text. About 50 lines in `src` still have one between two phrases. Seen on screen: the connection error (`src/lib/errorMessages.ts:37`, "Connection refused", dash, "the service may not be running on this port"), the trial strip (`VaultPanel.tsx:342`, "Pro Trial", dash, days left), the empty favourites text (`EntryTree.tsx:1106`, "No favorites yet", dash, "right-click an entry to add one"), the Command tab hint (`CommandTab.tsx:84`), and toasts in `EntryTree.tsx:393` and `:522`.
- Screenshot: ![connection error](vaults-v17-connection-error-em-dash-light-1440.png)
- Suggested fix: Replace each with a full stop or a colon ("Connection refused. The service may not be running on this port."). A lint check for em dashes in string literals would keep it from coming back.

### V18. Jargon and platform hints inside the editors

- Severity: rough
- Screen: Credentials, Information and Security tabs
- What is wrong:
  - TOTP: "Secret Key (Base32)", "Issuer" and "Account" with no hint which are optional.
  - Notes placeholder: "Optional notes... (supports Markdown; !!secret!! is stored encrypted when you save)".
  - A Password entry also shows a Private Key box and the TOTP block.
  - RDP Security: the NLA warning tells the user to edit `/etc/hosts`, which a Windows user does not have.
  - The dialog is taller once the TOTP form opens, so its top edge jumps (the title moved up about 30 px in the capture).
- Screenshots:
  - ![TOTP form](vaults-v18-totp-form-light-1440.png)
  - ![NLA hint](vaults-v18-nla-hint-light-1440.png)
- Suggested fix: "Setup key (from the QR code page)" for Base32; mark optional fields "(optional)"; explain `!!secret!!` in a help line, not the placeholder; show the Private Key box only for SSH key entries; word the NLA hint by platform. Keep the dialog height fixed and scroll inside it, as it already does at 1024 wide.

### V19. "Saving to" shows a file name, and the folder dialog's Appearance buttons read "Default" twice

- Severity: rough
- Screen: New folder, New entry and Edit entry dialogs
- What is wrong: The strip reads "Saving to: Northwind Infrastructure.conduit", but the panel calls the vault "Northwind Infrastructure". In the folder dialog the two Appearance buttons are both "Default"; the entry dialogs call them "Default Icon" and "Default Color".
- Cause (read in code): `VaultContextStrip.tsx` shows the file's last path part; `FolderDialog.tsx:99-100` passes `["Default", "Custom"]` for both pickers.
- Screenshot: ![folder dialog](vaults-v19-folder-dialog-light-1440.png)
- Suggested fix: Use the vault's display name. Use "Default icon" and "Default colour" labels in both dialogs.

### V20. Dates are written two ways

- Severity: rough
- Screen: Settings > Backup and Settings > Sync
- What is wrong: Backup says "Last backup: 12/10/2026, 8:08:57 AM" (month first, with seconds); Sync says "You can release this vault on Dec 17". A reader in most of the world cannot tell 12/10 from 10/12.
- Screenshot: see V4's Backup screenshot above.
- Suggested fix: One date helper with a written month ("Dec 10, 2026, 8:08 AM"), used on both pages.

### V21. The vault hub is a small card in a large empty window

- Severity: polish
- Screen: Vault hub
- What is wrong: At 1440x900 the hub is a 768x400 card centred in white. The right column is vertically centred on its own height, so it starts about 100 px below the card's top while the left column is centred separately; the two do not align. A recent vault shows the folder path, not the file. The hub screen shows no Settings or account control.
- Screenshot: ![hub](vaults-v21-hub-light-1440.png)
- Suggested fix: Top-align both columns, use the file name in Recent Vaults, and add an account menu.

### V22. Renaming a folder draws a bare text box

- Severity: polish
- Screen: Vaults panel, Rename
- What is wrong: Inline rename replaces the whole row with an input that starts at the panel's left edge. The folder icon, arrow and indent vanish, and the tree below jumps.
- Screenshot: ![inline rename](vaults-v22-inline-rename-light-1440.png)
- Suggested fix: Keep the row's twistie, icon and indent and replace only the label with the input.

### V23. Shortcut tips say Ctrl on a Mac

- Severity: polish
- Screen: Vaults panel header and footer
- What is wrong: Tips read "New Entry (Ctrl+E)", "New Folder (Ctrl+Shift+N)", "Hide vaults (Ctrl+B)", "Settings (Ctrl+,)" on macOS, while the Quick Connect button on Home shows "⌘N".
- Cause (read in code): `VaultPanel.tsx:215,224,230,362` hard-code "Ctrl"; `dashboard/home/QuickBar.tsx:83` uses `IS_MAC`.
- Suggested fix: One shortcut formatter that uses `IS_MAC`, used by both.

### V24. Capital letters and words differ between panels

- Severity: polish
- Screen: menus, buttons, chat panel
- What is wrong: Menus and buttons use Title Case ("Start a Chat About This Asset", "Add Knowledge Article", "Open Vault File", "Create Team Vault..."), while the chat list uses sentence case ("New chat", "Needs you", "Search chats", "No chats yet"). The same thing is an "asset" (menu, chat button), an "entry" (dialogs, Home) and a "session" (tabs).
- Suggested fix: Sentence case everywhere (the newer panels already do it). Pick "entry" for saved items and "session" for open connections, and drop "asset" from user text.

### V25. The focus ring is 1 px and inside small buttons

- Severity: polish
- Screen: all controls
- What is wrong: Focus is a 1 px solid ring with a -1 px offset (`rgb(3,105,161)` light, `rgb(14,165,233)` dark, 6.3 to 1 in dark). It is the same everywhere, which is good, but on the 20 px icon buttons it hugs the glyph and is easy to miss.
- Suggested fix: A 2 px ring with a 1 px offset for icon-only buttons.

### V26. The Agent trust switch has no name

- Severity: polish
- Screen: Settings > Team
- What is wrong: The only switch on the page has no `aria-label`, so it is announced as "switch" with no purpose. (The visible text above it is a separate paragraph.)
- Suggested fix: `aria-label="Agent trust"`, or tie it to its heading with `aria-labelledby`.

### V27. Deleting a folder does not say it can be undone

- Severity: polish
- Screen: Delete folder confirm
- What is wrong: "This folder contains 3 items. Are you sure you want to delete "Production" and all its contents?" gives no hint that Settings > Sync > Recently deleted can bring items back.
- Screenshot: ![delete confirm](vaults-v27-delete-folder-confirm-light-1440.png)
- Suggested fix: Add a line such as "You can bring them back from Recently deleted in Settings, Sync" and consider an Undo toast.

### V28. Required fields are marked two ways

- Severity: polish
- Screen: Entry dialogs
- What is wrong: Name has a red asterisk; "Username *" on SSH is a plain dark asterisk in the label text.
- Screenshot: ![required markers](vaults-v28-required-marker-light-1440.png)
- Suggested fix: One required marker component for every labelled field.

## What already works well

Keep these as they are:

- The lock warning: "1 chat is using this vault right now" names the chat and the button says "Lock and pause 1 chat" (![lock warning](vaults-v27-lock-warning-light-1440.png), ![dark, 1024](vaults-v27-lock-warning-dark-1024.png)).
- The trust dialog: plain words, what changes, when trust ends, an inline wrong-password message (![trust dialog](vaults-v26-trust-dialog-light-1440.png)). Team trust says the admin allows it and asks for no password.
- The session error screen (icon, reason, Reconnect, Close). Ended sessions leave Open sessions at once.
- Dark mode is consistent with light and passes contrast almost everywhere (V16 lists the exceptions).
- At 1024 wide the Chats and Vaults panels fold into one rail with a Chats and Vaults switch, and dialogs still fit.

## Fixed

Branch `build/ux-fix-vaults`. After screenshots were taken by rerunning the review driver on this branch (sections `50` to `57`), named `vaults-fixed-vNN-*`. Dark runs are marked. Findings with no screenshot are covered by the tests named in the commit.

| Id | Commit | After |
|---|---|---|
| V1 | 10c2a5bb | ![tree](vaults-fixed-v01-tree-long-names-light-1440.png) ![dark](vaults-fixed-v01-tree-long-names-dark-1440.png) ![two vaults](vaults-fixed-v01-v04-v08-two-vaults-light-1440.png). The list is 287 of 287 px wide, Lock and Trusted sit inside the panel, long names end in an ellipsis |
| V2 | 10c2a5bb | ![keyboard](vaults-fixed-v02-keyboard-focus-light-1440.png). One tab stop per tree, arrows, Home, End, Enter, F2 and Space work |
| V3 | 306cf560, e5f22840 | ![asset chat](vaults-fixed-v03-asset-chat-reach-light-1440.png). The new chat reaches only "Northwind Infrastructure"; "Can reach" shows once, in the top bar |
| V4 | 66a2680a | ![two vaults](vaults-fixed-v01-v04-v08-two-vaults-light-1440.png) ![sync page](vaults-fixed-v13-settings-sync-light-1440.png) ![backup page](vaults-fixed-v13-settings-backup-light-1440.png) |
| V5 | ec05e9d3 | ![tabs](vaults-fixed-v05-tab-strip-light-1440.png). Tabs keep 128 px; a disconnected tab shows a triangle |
| V6 | 217172f5 | ![list](vaults-fixed-v06-open-sessions-names-light-1440.png) ![bar](vaults-fixed-v06-web-session-bar-light-1440.png). A web entry's session is named after the entry in main (electron `web_session_create`) |
| V7 | 4b0e48bf | ![menu](vaults-fixed-v07-vault-menu-light-1440.png). Escape closes it and returns focus, ArrowDown works, "Lock Northwind Infrastructure" |
| V8 | 66a2680a | ![team vault gear](vaults-fixed-v01-v04-v08-two-vaults-light-1440.png). The bar is gone; the gear is in the vault's section |
| V9 | 811b7f34 | ![picker](vaults-fixed-v09-type-picker-light-1440.png) |
| V10 | e1580ac3 | ![home](vaults-fixed-v10-home-counts-light-1440.png). "9 entries and 5 folders", tiles add up to 9 |
| V11 | 45a51b44 | "Move to..." is in the entry and folder menus (native menu, so no page screenshot); tests drive it |
| V12 | e5f22840 | ![1440](vaults-fixed-v12-chat-header-light-1440.png) ![1024](vaults-fixed-v12-chat-header-light-1024.png). The model keeps its label at 1024 and the bar wraps |
| V13 | b4674f9e | ![sync](vaults-fixed-v13-settings-sync-light-1440.png): one Done button |
| V14 | 811b7f34 | ![title](vaults-fixed-v14-v15-v28-new-password-light-1440.png): "New Password Entry" |
| V15 | 811b7f34 | same screenshot: Create stays pressable, "Enter a name" under the field, "Domain admin login" placeholder |
| V16 | 257b959f | ![dark fields](vaults-fixed-v16-dark-editor-inputs-dark-1440.png) ![Trusted dark](vaults-fixed-v16-trusted-badge-dark-1440.png). Dark field edge 3.26 to 1 (was 1.31), light 3.49 to 1; Trusted text 9.8 to 1 (was 2.94). Every scheme and mode is gated in `tokens-cascade.test.ts` |
| V17 | 7ff6f030 | 41 strings in src; `noEmDashes.test.ts` fails on any new one in text shown to people |
| V18 | 811b7f34 | ![totp](vaults-fixed-v18-totp-form-light-1440.png). The dialog is a fixed 640 px tall (no jump at 640 before and after the form opens) |
| V19 | 811b7f34 | ![folder dialog](vaults-fixed-v19-folder-dialog-light-1440.png) |
| V20 | 66a2680a | "Last backup: Dec 10, 2026, 9:04 AM" in ![backup](vaults-fixed-v13-settings-backup-light-1440.png) |
| V21 | 995263dc | ![hub](vaults-fixed-v21-hub-light-1440.png) |
| V22 | 10c2a5bb | ![rename](vaults-fixed-v22-inline-rename-light-1440.png). The rename already kept the arrow, icon and indent; the review's capture was the sideways scroll of V1 |
| V23 | 66a2680a | Tips read "New Entry in Northwind Shared Operations (⌘E)" |
| V24 | 9c4adaa6 | Partly: "asset" became "entry" in the entry menu. Title Case in menus and buttons stays: live suites click several of them by exact text |
| V25 | 426a0193 | 2 px ring inside the edge of icon-only buttons |
| V26 | skipped | The switch is named: its row's label points at it, and `TeamAgentTrustSetting.test.tsx` finds it by the name "Agent trust". The review looked for an `aria-label` attribute only |
| V27 | 42f4b833 | Folder and multi-delete confirms say items come back from Recently deleted when the vault syncs |
| V28 | 811b7f34 | ![required](vaults-fixed-v28-required-marker-light-1440.png) |

### From the shell review (shell.md)

| Id | Commit | After |
|---|---|---|
| S5 | see `git log` for "Agents ask first" | The untrusted state is a bordered button reading "Agents ask first", its tip says this is the safe default and what a click does. The live `trust` suite passes with the new label |
| S9 | ec05e9d3 | Same cause and fix as V5: tabs keep 128 px, the pinned Chat and Home tabs never shrink, the strip scrolls. Chat and Home were left with their labels, and no fade edges were added |
| S18 | 7ff6f030, plus the two strings in `electron/ipc/command.ts` | Same sweep as V17; `EnginePicker.tsx` is left to the shell fixer's rewrite (C24 and S6 cover the same line) |

## Reproducing

`node scripts/verify/ux-review/repl.mjs --mode light|dark --size normal|small --user pro|team --cmd <dir>` launches one device. Write a file holding a section path (for example `sections/31-team-data.mjs`) as `<dir>/<name>.run` to run it, and `<dir>/quit` to stop. Take the shared live lock first. Output lands in `.verify/ux-review/<mode>-<size>/`.
