# 061 findings: macOS Keychain gap and team vaults on window close

Check for ticket [061](../issues/061-check-macos-keychain-gap-and-team-vaults-on-window-close.md). Gates tickets [063](../issues/063-grant-and-remove-trust.md), [064](../issues/064-start-unlock-macos.md), [065](../issues/065-trust-ending-triggers.md), [066](../issues/066-trusted-vaults-stay-open-on-window-close-and-screen-lock.md) and [072](../issues/072-running-from-the-tray-macos.md). Written 2026-12-03 against the integration branch at 7bfacb9 (Electron 44.4.5).

**Short answer.**

- **Q1, the Keychain gap: yes.** Any program running as the user can start Conduit's own binary as Node (`ELECTRON_RUN_AS_NODE=1`), read Conduit's Keychain item with no prompt, and decrypt everything Conduit seals with the OS secure store. This was shown end to end on an ad-hoc signed copy of the packaged build. It needs no foreign code: the `koffi` FFI module ships inside the macOS app, signed with Conduit's own identity, and calls the Keychain directly. On a Developer ID build it is expected to behave the same (same program, same Team ID), but that last step needs the owner's signed build; a two-minute check is at the end. Trust as the spec defines it writes nothing new to disk, so this gap neither grows nor shrinks with trust.
- **Q2, team vaults on window close: on the integration branch, no.** Since ticket 015, closing the window locks every open vault, team vaults included, and an outside program is refused afterwards. On the shipped app (`main`, release 0.18.3) the answer is yes: closing the window locks only the personal vault, a team vault stays open in the main process for agents while the window shows locked, and idle and screen lock are skipped while a team vault is open. Ticket 066 must build on the integration rule, not the shipped one.

## How this was checked

- **Build.** `CONDUIT_ENV=production npm run build`, then `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir` (electron-builder 26.16.1). Not signed with any identity, not notarized, not published. Its fuses read the same as the installed release: `RunAsNode` Enabled, `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` Disabled, `EnableEmbeddedAsarIntegrityValidation` and `OnlyLoadAppFromAsar` Enabled.
- **Scratch copies, outside the repo.** In each copy the app code (`app.asar`) was replaced by a 30-line probe app, so nothing contacted any server and no Conduit data was read. The bundle and its helpers were renamed to a test-only name (`Conduit061Probe`, identifier `com.conduit.probe061a`), the `conduit://` and `.conduit` handlers were removed from `Info.plist`, the asar integrity hash was updated, and the copy was ad-hoc signed (`codesign -s -`) with the hardened runtime and `build/entitlements.mac.plist`. A second copy was signed with the same entitlements minus `com.apple.security.cs.disable-library-validation`.
- **The probe's own Keychain item.** The probe app called `safeStorage.encryptStringAsync`, the API `electron/services/secure-store/secure-store.ts` uses, so Chromium created its own item: service `Conduit061Probe Safe Storage`, account `Conduit061Probe Key`, in the login keychain (`~/Library/Keychains/login.keychain-db`). By the same naming rule, Conduit's real item is `Conduit Safe Storage` (account `Conduit Key`); it was never named, read or listed.
- **No dialogs.** Every Keychain read ran with `SecKeychainSetUserInteractionAllowed(false)`, so a refusal shows as an error code (`-25293`, `-25308`), never a prompt.
- **Team vaults.** Code read on both branches, the existing unit tests, and one live run of the dev build against the local Appwrite stack (`http://localhost:8085`) through a temporary harness scenario that was not committed.
- **Clean-up.** Both test Keychain items were deleted and a later lookup returned "not found" (exit 44). Scratch copies, the build output, the probe's preferences file and its LaunchServices registration were removed. The installed `/Applications/Conduit.app` was only inspected (fuses, entitlements, file list, signatures), never run. Nothing ran against production Appwrite.
- **Tags.** Verified (ad-hoc): run on the ad-hoc signed scratch copy. Verified (code read): the code path was read end to end. Verified (live): run in the dev build through the live harness. Needs the owner's signed build: only a Developer ID signature can show it. Assumed: neither.

## Q1. Does the run-as-Node gap let another process open Conduit's Keychain item?

**Answer.** Yes, on an ad-hoc build, with no prompt and no foreign code. A Developer ID build is expected to match; the owner's check below confirms it.

**Evidence.**

| Who asked for the probe's item | Result | Tag |
|---|---|---|
| The probe app in normal mode (`safeStorage.encryptStringAsync`) | Item created; seal and open round trip; sealed bytes start with `v10` | Verified (ad-hoc) |
| Conduit's binary run as Node, loading the bundled `koffi` from `app.asar.unpacked` and calling `SecKeychainFindGenericPassword` | Status 0, a 24-character key returned, no dialog. With it (PBKDF2-SHA1, salt `saltysalt`, 1003 rounds, AES-128-CBC) the probe's sealed test string decrypted correctly | Verified (ad-hoc) |
| Plain Node (another signed program), same `koffi`, same call | Refused, `-25293` | Verified (ad-hoc) |
| Conduit's binary run as Node, loading a foreign test dylib (`process.dlopen`), copy with `disable-library-validation` | The dylib loaded and read the item, status 0 | Verified (ad-hoc) |
| The copy signed without `disable-library-validation` | The ad-hoc copy cannot load even its own Electron Framework ("mapping process and mapped file (non-platform) have different Team IDs"), so an ad-hoc build cannot say whether dropping the entitlement blocks foreign code | Needs the owner's signed build |
| The owner's check script below, dry run on another ad-hoc copy | add 0, read 0, plain Node `-25293`, delete 0, read after delete `-25300` (not found) | Verified (ad-hoc) |

**What the ad-hoc runs prove.**

- The Keychain does guard the item: a different program is refused. Verified (ad-hoc).
- The item Chromium creates trusts the app's main executable. Conduit's binary run as Node is that same executable, so the Keychain lets it in. Verified (ad-hoc).
- The item lives in the login keychain, a file-based keychain. Access is decided by the item's list of trusted programs and its partition list. Data protection classes (`kSecAttrAccessible`), keychain access groups and biometric access control do not apply to it. Verified (ad-hoc) for where it lives; the rest follows from that.
- `koffi` ships in the macOS package. `scripts/prune-native-prebuilds.cjs` keeps each package's binary for the platform being built, and `koffi` is only "required" on Windows, so the `darwin_arm64` binary stays (verified, code read and the built file list). The installed release 0.18.3 has `app.asar.unpacked/node_modules/koffi/build/koffi/darwin_arm64/koffi.node`, signed with the same Team ID as the app (verified, static check of the installed app). The app loads `koffi` only on Windows (`electron/services/autotype/global-type.ts`, `electron/services/command/win32.ts`; verified, code read).

**What only a signed build can show.**

- With a Developer ID signature, the trusted-program entry is a code requirement (bundle id plus Team ID) and the partition list names the Team ID. The run-as-Node process is the same signed executable, so it should match both. Assumed; the owner's check settles it.
- Library validation on a real Team ID: Apple lets a hardened process load code signed with its own Team ID. So even with `disable-library-validation` removed, the bundled `koffi` should still load and the gap stays open. Assumed; owner's check step 5.

**What one Keychain key opens.** Every secret Conduit seals goes through the one `Conduit Safe Storage` key (verified, code read):

- Saved unlock entries `{dataDir}/auto-unlock/*.auto.enc`: the master password (`electron/services/vault/auto-unlock-electron.ts`).
- Quick Unlock entries `{dataDir}/biometric/*.bio.enc`: the master password. Touch ID is app logic only: a Swift `LAContext` helper runs, then the file is opened with `safeStorage`; no Keychain access control is involved (`electron/services/vault/biometric.ts`).
- The team identity private key (`electron/services/vault/team-crypto.ts`; plain base64 when the store is unavailable). Team vaults open with no password on this computer (`docs/AUTO_UNLOCK.md` 4.7), so this key plus the session below is enough to read every team vault the user belongs to. Assumed (not run end to end).
- The sign-in session file (`electron/services/auth/session-file.ts`).
- The keys of saved chats and of the agent activity log (`electron/services/secure-store/sealed-lines.ts`, used by `saved-chats.ts` and `action-log-store.ts`).

**Not reachable through this gap.** A vault held open in the running app's memory. The run-as-Node program is a separate process, and the hardened runtime without `get-task-allow` stops it from reading Conduit's memory. Assumed (not tested). So keeping trusted vaults open in memory, as the spec plans, adds no exposure through this gap; the bigger live risk stays the MCP socket, which the "Allow external agents" switch and the approval mode cover.

**What would close it** (not in this ticket; for owner decision 10.9 and a hardening ticket):

1. Turn `runAsNode` off. Nothing else then runs inside Conduit's signature, because the other fuses already block a debugger, `NODE_OPTIONS` and a loose app folder. It needs another program to start `mcp/dist` (the trade-off written up in ticket 036a and `docs/AUTO_UNLOCK.md` 6.0). This is the robust fix.
2. Weaker: stop shipping `koffi` on macOS and drop `disable-library-validation`. The second half needs a signed-build check that node-pty, better-sqlite3, sharp and the FreeRDP helper still load. Any later native module that can call system functions or load other code reopens the gap.

## Q2. Do team vaults already stay open in the main process after the window closes?

**Answer.** On the integration branch, no: closing the window closes every open team vault and its sessions, and agents are refused. On the shipped app, yes.

**Evidence, integration branch.**

- The window `close` handler (`electron/main.ts`) calls `lockAndHideOnClose` (`electron/ipc/window-close-lock.ts`) with `lockVaultFromMain`, which runs `lockOpenVaults` (`electron/ipc/vault-locks.ts`): every personal vault, then `lockTeamVaults`, which closes each team vault's sessions and calls `teamVaultManager.closeTeamVault`. That stops the vault's sync, calls `vault.lock()` and gives back its cloud lock (`electron/services/vault/team-vault-manager.ts`, `closeHeld`). A personal lock that fails part way still closes the team vaults. Verified (code read). Came in with ticket 015 (commit ab4d382).
- Idle and screen lock use the same `lockVaultFromMain`, and their `canLock` is `hasVaultToLock`, which counts open team vaults (`electron/ipc/vault-idle.ts`). Verified (code read).
- Unit tests pass (`npx vitest run electron/ipc/__tests__/window-close-lock.test.ts electron/ipc/__tests__/vault-locks.test.ts`: 20 passed), among them "with only a team vault open, the team vault and its sessions close before the window says locked" and "locks every personal vault and every team vault, each with its own sessions". Verified (run).
- Live run (dev build, local Appwrite, temporary scenario, PASS): a Team user opened a personal vault and a team vault; `open_vaults_list` showed both; an outside program's `entry_list` on the team vault answered with its entry. After closing the window to the tray, `open_vaults_list` was empty, `entry_list` on the team vault id was refused with `VAULT_NOT_OPEN` carrying no team data, `entry_list` with no vault was refused with `VAULT_LOCKED`, and reopening the window from the tray opened nothing by itself. Verified (live).
- `docs/FEATURES.md` already says closing the window, idle and screen lock "lock every open vault, personal and team".

**Evidence, shipped app (`main`, 0.18.3).**

- The `close` handler calls `lockVaultFromMain`, which there runs only `lockPersonalVault`; for a team vault it only sends `vault-locked-by-system`, and the renderer then clears its own state (`setLocked`, sessions, entries) without calling `team_vault_close`. `closeTeamVault` runs only from the `team_vault_close` IPC and when another team vault opens. Verified (code read on `main`).
- The idle lock's `canLock` is false whenever a team vault is open, so neither idle time nor the screen lock locks anything then. Verified (code read on `main`).
- Not run on the release: it would need a real account.

**What this means.** Team vaults are not trusted by accident on the integration branch, so 066 does not inherit an unguarded case. Users upgrading from 0.18.x will see team vaults lock on window close, idle and screen lock where they used to stay open; that belongs in the release notes.

## What tickets 063 to 066 and 072 must do

- **063 Grant and remove trust.** Keep trust in memory plus a non-secret per-vault flag in app settings; never seal a vault key, a password or a "trusted set" for trust, because anything sealed is readable by any program running as the user (Q1). Keep the unit check that granting trust writes nothing new to disk. The warning must not say the OS keychain keeps other programs on this Mac away from the vault. A team vault needs a team admin's allow (073): note that its identity key and session are already sealed with the same Keychain key.
- **064 Start unlock.** Touch ID reuses Quick Unlock's `.bio.enc` entries; there it is a convenience, not protection against programs running as the user. Do not add a new sealed file to make "one Touch ID opens every vault" work; open each vault from its own existing entry. Nothing in Q1 blocks the feature.
- **065 Trust-ending triggers.** Trust leaves nothing on disk to wipe: ending it is locking the vault (if no other rule keeps it open) and clearing the in-memory flag and the settings flag. Sign-out already forgets saved unlocks; keep that order. No Keychain work.
- **066 Trusted vaults stay open on window close and screen lock.** Today's rule (integration) locks every vault, personal and team, on close, idle and screen lock. Change all three paths (`lockAndHideOnClose`, `startVaultIdleLock`, and the lock-all in `vault-locks.ts`) so they skip trusted vaults of either kind and keep locking untrusted ones, team vaults included; keep the current tests as the untrusted case. Do not assume team vaults already stay open: that is only true of the shipped app. Send `vault-locked-by-system` only when something locked (already so) and do not let the renderer clear a vault that stayed open. Holding trusted vaults in memory adds no exposure through the Keychain gap (assumed).
- **072 Running from the tray.** The tray's "vaults open" count must include trusted team vaults that stay open. Saved chats and the activity log seal their keys with the OS store, so running from the tray with the screen locked relies on the login keychain staying unlocked; it does by default (assumed), and once the key has been read Chromium keeps it for the run (assumed). Owner's check step 6 covers it.

## The owner's check on a real signed build (about 5 minutes)

This uses only a test item named `Conduit Check 061 (test only)`. It never reads Conduit's own Keychain item and never starts the app's UI, so it is safe to run against the installed release; no build is needed.

1. Save this as `/tmp/keychain-check.js`:

   ```js
   const SERVICE = 'Conduit Check 061 (test only)';
   const ACCOUNT = 'test';
   const koffi = require(process.env.KOFFI);
   const sec = koffi.load('/System/Library/Frameworks/Security.framework/Security');
   const noUi = sec.func('int32 SecKeychainSetUserInteractionAllowed(uint8 state)');
   const add = sec.func('int32 SecKeychainAddGenericPassword(void *kc, uint32 sl, const char *s, uint32 al, const char *a, uint32 pl, const char *p, void *item)');
   const find = sec.func('int32 SecKeychainFindGenericPassword(void *kc, uint32 sl, const char *s, uint32 al, const char *a, _Out_ uint32 *len, _Out_ void **data, _Out_ void **item)');
   const del = sec.func('int32 SecKeychainItemDelete(void *item)');
   const mode = process.argv[2];
   noUi(0);
   const n = (s) => Buffer.byteLength(s);
   let status;
   if (mode === 'add') {
     status = add(null, n(SERVICE), SERVICE, n(ACCOUNT), ACCOUNT, 12, 'test-value-1', null);
   } else {
     const len = [0];
     const data = [null];
     const item = [null];
     status = find(null, n(SERVICE), SERVICE, n(ACCOUNT), ACCOUNT, len, data, item);
     if (status === 0 && mode === 'delete') status = del(item[0]);
   }
   console.log(JSON.stringify({ mode, runner: process.execPath, status }));
   ```

2. In Terminal:

   ```sh
   APP=/Applications/Conduit.app
   export KOFFI="$APP/Contents/Resources/app.asar.unpacked/node_modules/koffi"
   ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Conduit" /tmp/keychain-check.js add
   ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Conduit" /tmp/keychain-check.js read
   node /tmp/keychain-check.js read
   ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Conduit" /tmp/keychain-check.js delete
   ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Conduit" /tmp/keychain-check.js read
   ```

3. Expected if the gap is real on signed builds: `add` 0, `read` 0 with no dialog, plain `node` `-25293` or `-25308`, `delete` 0, the last `read` `-25300` (gone). If the first `read` is not 0, the signed build closes the gap: say so in this file and tickets 063 to 066.
4. Check that no dialog appeared at any step. If one did, click Deny and note which step.
5. Only if dropping `disable-library-validation` is being considered: copy the app to a scratch folder, re-sign the copy with the same Developer ID, hardened runtime and `build/entitlements.mac.plist` minus that key, then run step 2 with `APP` set to the copy. Expected: `koffi` still loads and `read` is still 0, which shows that dropping the entitlement alone does not close the gap. Delete the copy afterwards.
6. Optional, for 072, on a build that has saved chats: start a chat, close the window to the tray, lock the screen for a few minutes while the chat runs, then unlock the screen, reopen Conduit and check that the chat was saved and no Keychain prompt appeared.
7. Delete `/tmp/keychain-check.js`.
