# Vault scope: every action names its vault

Branch `build/vault-scope`. Written before the code. Private plan, not for publishing.

Owner's point: "There's fundamentally something wrong with our concept of the initial vault that gets opened." Many vaults are open at once, but Home, the ownership banner, Settings Security, Backup and Sync, File > Export and the credential picker act on one hidden "front vault" (`activeVaultId`). Rule after this build: nothing acts on a vault the user did not name or select. `activeVaultId` stays only as "the vault the user is working in" (the selected tree row, New Entry's "Saving to", the Sync review screens).

## What exists today (read in code)

- `activeVaultId` is the vault last clicked or focused in the Vaults pane. `isUnlocked`, `vaultType`, `teamVaultId`, `lockedReason` follow it (`open-vault-list.ts` `singleVaultFields`). `personalInFront` gives its id to backup, cloud backup, biometric, auto-unlock and sync calls. `vaultInvoke` without an id names it too.
- The main process already takes a `vaultId` on every backup, biometric and sync call (`personal-target.ts`) and refuses an unnamed call when several vaults are open. So the front vault is a renderer idea only.
- Local backup on/off, folder and retention are one computer-wide setting (`settings.local_backup_enabled`, `local_backup_path`, `local_backup_retention_days`). `local_backup_enable` / `_disable` write it for "the vault named", and `wireBackupServices` reads it for every personal vault at unlock. So turning backup off "for Lab" stops it for every vault at its next unlock. Cloud backup is already per vault (stored in the vault file).
- With no vault open, `App.tsx` replaces the whole window with the full-screen Vault Hub (`showVaultHub`). Close vault (build/vault-actions) keeps the shell and shows "No vault is open." in the Vaults pane. Two screens for one state.
- The pinned Chat and Home tabs exist only while a vault is unlocked (`ensurePinnedTabs`), and Home is added last, so it is the tab in front at every launch.
- Home counts and lists only the front vault's entries (`entries` of the entry store), with no vault name.
- Soft-lock banners (open elsewhere, not owner, update needed) read the front vault's `lockedReason`; grace and shared banners read the front vault's `sync_get_state`.
- Trust that ends by itself (30 days unused, password changed, lost team rights, account change) only updates the trust list; nothing tells the user.

## What changes

### 1. Open on Chat; slim Home over every open vault

- `ensurePinnedTabs` adds the Chat tab whenever the shell shows (a vault is not needed: chats are stored by the computer), and Home only while a vault is open. When it creates the Chat tab it leaves Chat in front, so every launch and every first unlock lands on Chat. Home stays one click away (the Home button in the account footer, View > Home, Cmd+Shift+H).
- Home keeps what has no other place and covers every open vault, naming the vault on each row:
  - Header: "Welcome back" and one line per open vault count ("Work: 12 entries", "Lab: 3 entries").
  - Recently connected: each open vault's history (`connection_history_recent` with that vault's id), merged by time, vault name on each row.
  - Favorites: every open vault's starred entries, vault name on each row.
  - Needs attention: backup items per open personal vault (`local_backup_get_state` and `cloud_sync_get_state` with its id), password age per vault (`password_ages` with its id), sync items for the vault the sync screens follow, each item naming its vault. Plan items (connection limit, device limit, trial) name none: they are about the account.
  - Agent learnings and AI activity: every open vault, vault name on each row.
  - Dropped: Open now (the Chats list holds sessions since build/chat-sessions), the quick search bar (the Vaults search covers every vault), Vault status and Overview (one vault's numbers; the footer holds sync and backup state). Their ids stay readable in saved Home settings and are ignored.
  - Empty state (no entries in any open vault): "Start a chat" first, then New Entry.
- With no vault open the Home tab is not shown; the footer Home button opens Chat instead.

### 2. No vault open keeps the shell

- The full-screen Vault Hub is retired. With no vault open (first run, Lock, Lock All, Close of the last vault, a skipped startup vault) the window is the normal shell: Chats pane, Chat tab, account footer, and a Vaults pane that shows the Hub's content.
- The Vaults pane's no-vault block: "No vault is open", "Select a vault to get started", New Vault and Open Vault File, then the auto-connect error with Retry and the "changes only on this device" warning (both moved from the Hub). Below it, as today, the recent vault files and team vaults as locked rows with Unlock. The vault menu button in the pane header keeps the full recent list, hidden team vaults, Create Team Vault and Upgrade to Team.
- Locked rows gain what the Hub rows had: the Startup tag, and on the row menu "Open at startup" / "Stop opening at startup" (reusing `recentVaultMenu`'s rules).
- Where the app truly has no shell: sign-in, onboarding, and the startup "Opening..." spinner. None needs the Hub; the spinner's "Go to Vault Hub" becomes "Skip", which lands on the same no-vault shell. So the Hub has no remaining place and `VaultHub.tsx` and `showVaultHub` are removed.
- Every lock path (one vault, Lock All, Close, idle lock, sign-out lock) ends in the same state: the shell with every vault as a locked row. build/menus-safety changes Lock All to stay in the shell; this build removes the Hub switch underneath it, so both land here.
- Copy that named the Hub ("Vault Hub" in Startup settings, the startup toasts, Remove from list) says "no vault" or points at the vault menu.

### 3. Per-vault settings

- Settings nav: a "Vaults" group with "All vaults", "Security", "Backup", "Sync". Ids stay `security`, `backup`, `sync` (old links work); "All vaults" is `vaults`.
- The three per-vault pages share one vault picker at the top ("Vault: [Work v]"), listing the open vaults. Opening Settings picks the vault the user is working in; the row menu's new "Vault settings..." (every open vault) opens Security on that row's vault. Choosing a vault in the picker also brings it to front, so the Sync page (which reads the sync store that follows the front vault) shows the same vault. Backup and Security pass the picked id in every call, so they never act on another vault even if the front changes underneath.
- Security (per vault): Quick Unlock, Automatic unlock, "Encrypt secrets in all notes", and the trust switch for this vault. A team vault shows what applies to it (no Quick Unlock).
- All vaults (this computer): Auto-lock (with the note that trusted vaults stay open) and a "Trusted vaults" list: each trusted vault by name, when trust was granted and last used, and "Stop trusting".
- The team "Vault settings..." row item (members and folder access) is renamed "Members and access...".
- `FrontVaultNote` is removed; the picker names the vault.

### 4. Local backup per vault (bug fix) and its migration

- New setting `local_backups: { [lineageId]: { enabled, path, retention_days } }`, keyed by the open-vault id (a personal vault's lineage id, the same key trust uses). Enable, disable and retention write only that vault's record. Unlock reads only that vault's record.
- Migration of the old computer-wide value, once, on the first read that finds `local_backups` missing:
  - If `local_backup_enabled` was true with a folder, write `local_backup_legacy: { path, retention_days, vault_files }`, where `vault_files` are the vault files this computer knew then (recent vaults, last vault file, startup vaults). With backup off, write nothing but the empty map.
  - When a personal vault unlocks with no record of its own and the legacy value exists, it adopts the old folder and retention (a record with `enabled: true`) if its file is in `vault_files`, or if the old folder already holds backups of this vault (`conduit-vault-<vault id>-*.enc`). That is exactly "every vault that had it": each vault that was backing up keeps backing up to the same folder, with the same retention.
  - A vault created after the update starts with backup off.
  - The old keys stay in the file untouched and are no longer read, so an older Conduit opened on the same computer behaves as it did.
- Tests: migration with backup on, off, missing; adoption by file and by existing backups; no adoption for a new vault; enable and disable of one vault leave another vault's record alone; retention per vault.

### 5. File > Export names its vault

- The Export dialog gets "Export from" with the open vaults (the same picker Import uses, shown when several are open). The folder list and the export call use the chosen vault. "Entire Vault" reads "Whole vault".

### 6. Credential picker (Cmd+Shift+Space) over every unlocked vault

- Lists logins from every unlocked vault, each row tagged with its vault's name; search covers the vault name too. The detail view and copy actions use the row's vault.
- The unlock screen shows only when no vault is unlocked. It follows open-vault changes, so a vault opened or locked in the main window updates the list.

### 7. Ownership and soft-lock banners per vault

- Soft-lock banners (open on another device, another account's vault, update needed) show once per such open vault, named: "Lab is open on another device." Their buttons act on that vault ("Use here instead" brings it to front first, then takes over as today; "Close vault" closes that vault).
- Grace and shared banners (another account's vault you may use until a date; another account using your vault) show for each open personal vault, from a new main call `sync_ownership_list` that returns the ownership answer of every held personal vault (the same `ownershipDto` `sync_get_state` uses, no file scan). "Make my own copy" uses that vault's file; "Release this vault..." brings that vault to front, then opens the release dialog as today. The "Later" dismissal was already per vault.

### 8. Trust that ends by itself tells the user

- The main process sends `vault-trust:ended` with the cause and the vaults when trust ends by itself (unused 30 days, password changed elsewhere or here, lost team rights, a different account). The window shows one notice per vault, naming it and the reason, for example "Lab is no longer trusted. No agent used it for 30 days. Agents ask you to unlock it again." A sign-out the user chose sends nothing.
- The notice stays until dismissed (the window may be hidden when it happens).

### 9. Settings rename

- "AI" reads "Chats and agents". Ids `ai`, `ai/agent` stay.

## Risks

- Data: backup migration. A wrong migration stops backups silently. Guarded by keeping the old keys, adopting by two independent signs (known file, existing backups), and tests for each path. Backups never get deleted by this change; only the on/off record moves.
- Leases and sync: no change to lock, lease or sync code. Lock paths only stop switching to the Hub.
- Team vaults: unchanged except the menu label and banners naming the vault.
- Startup: the startup routine still decides what opens; only the screen it lands on when nothing opens changes (shell instead of Hub). The live startup and lifecycle suites cover it.
- Live suites: they find the "hub" by the text "Select a vault to get started" and click New Vault and Open Vault File. The no-vault block keeps those words and buttons, so the suites keep working; suites that look for Hub-only parts (Hub rows, its Startup badge) move to the pane's locked rows.
- Other builders: build/menus-safety (Lock All confirm, stays in the shell) and build/chat-sessions (Chat tab) touch the same lock and pinned-tab code. Coordinated by message.
