# Vault actions: right-click menu, Close, Remove, File menu

Branch `build/vault-actions`. Written before the code.

## What exists today (read in code)

- Lock of one vault is `vault_lock_one` -> `lockOneVault` (electron/ipc/vault-locks.ts). A personal vault goes through `lockPersonalVaultOf` (closes its sessions, stops its backups, publishes, releases the device lease, drops it from the open-vault registry). A team vault goes through `lockTeamVault` (closes sessions, `closeTeamVault`: stops sync, locks, releases the cloud lock, drops it from the registry). So a locked vault is already out of the open set and shows as a locked row (recent file or team list).
- What can reopen a vault at the next launch: only `settings.startup_vault` (the list under "Open at startup", electron/ipc/startup-plan.ts) and, while that setting is null, the "last team vault used" rule (`last_vault_type` / `last_team_vault_id`). The trusted-vaults start prompt only lists trusted vaults and asks the person; it opens nothing by itself.
- The macOS File > Vault Management items act on the front vault in the renderer (`App.tsx` handlers). Rename and Change Password dialogs read `personalInFront(...)` / `teamVaultId` of the front vault. Lock Vault (`conduit:lock-vault` -> `vaultStore.lockVault` -> `vault_lock`) already locks every vault.
- Save Vault is `vault_save`: a SQLite WAL checkpoint. Every change is committed when it is made and lock closes the database, so it is not needed. It is dropped.

## What Close does

Close = Lock + stop opening at start. Main process, one IPC `vault_close {vaultId}` (rules in electron/ipc/vault-close-rules.ts):

1. Read the vault's file (personal) before locking.
2. `lockOneVault(state, vaultId)`: the same path as Lock, so sessions close and the device lease or cloud lock is released the same way. If it throws, nothing else changes and the vault stays open.
3. Remove the vault from the startup list (`withStartupRemoved`, matching by file or lineage, or team vault id) and forget its saved unlock (`removeAllExcept`). Removing the only startup vault leaves `[]` (the Vault Hub). A `null` setting stays `null`.
4. Team vault: if it is the "last team vault used", clear that rule so the null setting no longer reopens it.

The renderer asks `confirmVaultLock` first (chats using the vault are named, as for Lock), calls `vault_close`, then follows the locked state (`followLockedVaults`). Last open vault: the panel shows "No vault is open" with Open vault and New vault.

Trust is not changed by Close (it is a separate choice made with the master password). A trusted closed vault still appears on the start unlock prompt, which asks the person.

## What Remove from list does

Main process, `vault_remove_from_list {vaultId?, path?, teamVaultId?}`:

- Personal: Close it if open (above), then `removeRecentVault` (existing: drops it from recent vaults, clears startup entry, forgets its Touch ID password). The `.conduit` file is never touched.
- Team: Close it if open, then add its id to the new `settings.hidden_team_vaults`. The panel hides locked rows with that id. The Vault Hub and vault menu still list it ("Open Vault"). `team_vault_open` removes the id from the hidden list, so an opened vault is shown and a later Close does not hide it.
- Renderer asks first with `ConfirmDialog`: "The vault file is not deleted." Trust record is removed too if there is one (renderer calls `vault_trust_remove`).
- `settings_save` keeps the stored `hidden_team_vaults` (the renderer never writes it), the way it keeps `trusted_vaults`.

## Other new main-process piece

`vault_reveal_file {path}`: `shell.showItemInFolder`, only for a file that is an open vault's file or in the recent list. (`open_target` would open a `.conduit` file, not reveal it.)

## Files that change

- electron: `ipc/vault-close-rules.ts` (rules, new), `ipc/vault-close.ts` (IPC wiring, new), `ipc/hidden-team-vaults.ts` (pure settings helpers, new), `ipc/startup-vault.ts` (`stopOpeningAtStart`), `ipc/settings.ts` (`hidden_team_vaults`, kept by `settings_save`), `ipc/team-vault.ts` (unhide on open), `ipc/vault.ts` (`vault_save` removed), `main.ts` (File menu), `ipc/index.ts` (registration).
- renderer: `vault-panel/VaultSection.tsx`, `VaultList.tsx`, `useVaultSections.ts`, `panel-vaults.ts`, a new `vault-actions.ts` and `vault-menu.ts` (menu items per row), `RenameVaultDialog.tsx` and `ChangePasswordDialog.tsx` (take the vault they act on), `vaultStore.ts` (`closeOneVault`, `hiddenTeamVaults`, drop `saveVault`), `App.tsx` (drop dead handlers, rename dialog state keyed by vault), sync banners (Close vault names the front vault instead of locking every vault), `useKeyboardShortcuts.ts` label.

## Risks

- Data loss: none by design. Close and Remove never delete a file; Close publishes and releases like Lock. Remove forgets the local Touch ID password for that vault (existing behavior of removing a recent vault), said in the confirm text.
- Leases: Close uses the Lock path, so the lease release is identical. Startup changes happen only after the lock succeeded.
- Team vaults: hiding is local to the device and does not touch the server or membership.
- Sync: no change to sync code. The sync banners' "Close vault" button used to lock every open vault; it now closes the vault the banner is about.
- Rename for a team vault needs the vault role, which the app knows only for the front vault. The menu shows Rename for a team vault when the user is a team admin, or when the vault is in front and the user is its admin.
