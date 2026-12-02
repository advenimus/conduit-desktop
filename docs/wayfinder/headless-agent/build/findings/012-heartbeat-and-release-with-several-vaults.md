# 012 findings: server heartbeat and release with several vaults on one device

Spike for ticket [012](../issues/012-spike-server-heartbeat-and-release-with-several-vaults-on-on.md). Gates tickets [013](../issues/013-expand-a-set-of-open-vaults-beside-the-single-vault.md), [015](../issues/015-migrate-locking-works-per-vault.md) and [016](../issues/016-migrate-open-several-vaults-at-once-sync-slot-and-leases.md).

**Short answer.** Yes. Today's server already lets one device hold leases on several personal vaults at once. Heartbeat and release act on one vault only, the Free rule is per vault, and the 5-device cap counts devices. No server or schema change is needed. The limits that matter are on the desktop side: lease calls for many vaults must not all go out at the same moment, team vault locks are held by a single-slot client object, and a few counts and notices assume one vault.

## How this was checked

- **Code read end to end:** `appwrite/src/api/rpc/sessions.ts` (`acquire`, `heartbeat`, `release`, `peek`, `overCap`, `capVictim`, `deviceHolders`), `appwrite/src/api/handler.ts` (retry on conflict), `appwrite/src/api/uow.ts` (`guard`), `appwrite/src/schema/tables.ts` (`personal_vault_sessions`, `vault_locks`), `appwrite/src/api/policies.ts`. Desktop: `electron/services/vault-session/` (runtime, heartbeat, Realtime, session client), `electron/services/sync/app-sync-slot.ts`, `electron/services/vault/vault-lock.ts`, `electron/services/vault/team-vault-manager.ts`, `electron/services/state.ts`. iOS (read only): `conduit-iOS-private` at a55aa44, `Packages/ConduitSync/Sources/ConduitSession/` and `ConduitiOS/Features/Vault/Sync/`.
- **Real runs** against the local stack (`http://localhost:8085/v1`, project `conduit-dev`). The deployed `api` function matched this branch's `appwrite/` source (same deploy fingerprint as the stack's stamp). A throwaway script called the lease RPCs as real signed-in test users through the `api` function, the same path the app uses. 53 behaviour checks ran and all passed. Separate load runs (Q4) sent 1 to 20 calls at once; their failures are the finding. The script, users, teams and rows were deleted afterwards.
- **Tags.** Verified (run) means a live call showed it. Verified (code) means the code path was read end to end. Assumed means neither.

## Q1. Do heartbeat and release handle one device holding several vaults, personal and team, including several personal vaults?

**Answer.** Personal vaults: yes. Team vaults never use the personal lease; their own lock table also handles several vaults per user on the server. The desktop's team lock client does not (see the 016 list).

**Evidence, personal vaults.**
- The lease table's key is `(user_id, vault_key, device_id)` (`tables.ts`, `personal_vault_sessions`). One device gets one row per vault. Verified (code).
- `heartbeat` and `release` look up exactly that row and check `lease_id`. Neither reads nor writes another vault's row of the same device, except the plan passes below. Verified (code).
- A Free user's device acquired three personal vaults: all granted, all heartbeats `ok`, three `active` rows. Verified (run).
- 20 personal vaults on one device, calls made one at a time: 20 acquires granted, 20 heartbeats `ok`, 20 releases done. Verified (run).
- Two heartbeat passes touch other rows. The `plan_limit` pass ranks only the rows of the same vault. The `device_cap` pass groups rows by device and, if a device loses, displaces all of that device's rows. Both are by design. Verified (code and run, see Q3).
- A late heartbeat on a released vault answers `lost/released` and does not bring it back. Verified (run).

**Evidence, team vaults.**
- Team vaults never call `vault_session_*`. They open through `TeamVaultManager.openVault`, which takes a cloud lock in `vault_locks` only for users who are not on the Team tier (`team-vault-manager.ts`, step 1b). Team tier users take no lock at all. Verified (code).
- `vault_locks` is keyed by `vault_id`. One user locked two team vaults, refreshed both, released one, and the other stayed. No `personal_vault_sessions` row was created. Verified (run).
- A team vault lock belongs to the user, not the device: `acquireCloudLock` treats any lock row with `locked_by` equal to the user as its own (`vault-lock.ts`). Verified (code). Not new; noted because it means team locks never interact with the device cap.
- The desktop's `VaultLockService` holds one `lockedVaultId` and one heartbeat timer. `startHeartbeat` stops the previous timer. With two team vaults locked, only the last one is refreshed. The first expires after 60 s and another user could take it. Verified (code). Client only; the server is fine.

## Q2. Does releasing one vault leave the device's other leases intact?

**Answer.** Yes.

**Evidence.**
- `release` patches one row, chosen by vault, device and lease id. A wrong lease id is a no-op. Verified (code).
- Device with vaults v1, v2, v3 released v2: v2 `released`, v1 and v3 `active`, and their next heartbeats answered `ok`. Verified (run).
- A release carrying an old lease id left the row `active`. Verified (run).
- Free rule per vault: device 2 took over v1 with `takeover = true`. Device 1's v1 became `displaced/takeover`; device 1's v3 stayed `active`, and its heartbeat answered `ok`. Device 2 asking for v3 without takeover got `vault_limit`. Verified (run). This is ticket 016's "on Free, another device taking vault A leaves vault B open", confirmed on the server.
- Team: releasing one `vault_locks` row left the other. Verified (run).

## Q3. Does the five-device cap still count devices, not vaults?

**Answer.** Yes. A device counts once however many vaults it holds. Two details follow from it, both by design.

**Evidence.**
- `overCap` counts distinct `device_id`s among live rows. A device that already holds a live lease on another vault is never over the cap. `deviceHolders` groups rows by device and reports `vaults` per device. Verified (code).
- One Pro device opened 6 vaults, then 4 more devices joined (5 devices live). The first device opened a 7th vault: granted. All 7 heartbeats `ok`. A 6th device got `device_cap`; the peek listed 5 devices, the first one once with `vaults: 7`. Verified (run).
- **Detail 1: a cap take-over displaces a whole device.** When the 6th device took over, exactly one other device was displaced, all its rows at once. When the multi-vault device was the victim (idle, oldest), all 7 of its rows became `displaced/device_cap`, and a heartbeat on any of them answered `displaced, device_cap, by dev-7`. Verified (run).
- **Detail 2: a device with only released or expired rows is a new device.** After a device released both its vaults, a 6th device fit under the cap; when the first device came back it got `device_cap`. A device that released one of two vaults stayed counted and could open a new vault at the cap. Verified (run). This also means that after a sleep longer than 90 s (every lease expired), the first vault to re-acquire is checked like a new device. That is today's behaviour with one vault too.
- Team vault locks are not in `personal_vault_sessions`, so they never count toward the cap. Verified (run and code).
- **Busy is summed per device.** `deviceHolders` adds `busy.sessions` and `busy.jobs` over all of a device's rows. The desktop reports one device-wide busy count on every vault's heartbeat (`state.ts` `busy` counts every terminal, RDP, VNC, web session and job). With 7 vaults and 2 sessions, the device list showed 14 sessions. Verified (run). Today this shows in the desktop take-over dialog and the iOS `TakeoverSheet` (`holder.busySessions`). Only the boolean "busy" is used for ranking (`isBusy`), so who gets displaced is not affected. Verified (code).

## Q4. Is any server change needed?

**Answer.** No change is required. One server property shapes the client design: all lease calls of one account are serialised, so the desktop must not send many at once.

**Evidence.**
- `acquire`, `heartbeat` and `release` all take the guard `vault-acct:<user id>` (`sessions.ts`). The guard is optimistic: on a clash the commit fails and `handle` retries up to 8 times with a short random wait, then answers HTTP 409, code `40001` (`handler.ts`, `MAX_ATTEMPTS = 8`). Verified (code). The guard must stay per account, because the device cap is a per-account rule.
- Measured, all calls from one device sent at the same moment (local stack, so real network latency would add to this):

  | Simultaneous calls | Result |
  |---|---|
  | 1 | heartbeat about 145 ms |
  | 8 | all acquires, heartbeats and releases succeeded; 8 heartbeats took about 2 to 3 s in total |
  | 10 | one heartbeat in one of three rounds failed with `40001` |
  | 12 to 15 | 2 to 4 failures per batch |
  | 20 | 6 to 8 failures per batch; a batch took about 5.5 s |

  Verified (run).
- The same 20 vaults with calls made one at a time: no failures. About 280 ms per acquire, 210 ms per heartbeat, 160 ms per release. Verified (run).
- The desktop turns a `40001` into "unconfirmed", never into a denial (`session-client.ts` `invoke`). A failed heartbeat leaves the lease to expire after 90 s; a failed release leaves the row `active` for up to 90 s, which on Free blocks another device for that time. Verified (code). Nothing is lost, but the device shows "Offline: device check paused" and other devices see a stale holder.
- When calls would all go out at once today, if nothing changes: every runtime's heartbeat loop beats at once on `powerMonitor` resume (`heartbeat.ts` `resume`), each loop starts its 30 s timer at its own open time (so startup auto-unlock of several vaults lines them up), and quit releases each vault. Verified (code). Quit gives a release 2 s (`QUIT_RELEASE_TIMEOUT_MS`). 8 releases at once took about 1.3 s, 10 took about 2.7 s, 20 one at a time took about 3.2 s. Verified (run). Vaults past the budget fall back to the 90 s expiry, as a crashed app does today.
- Same vault key twice on one device (two copies of one lineage): the second acquire is granted with a new lease and the first lease then answers `lost/superseded`. Only one row exists. Verified (run). Both runtimes share the session nonce, so Realtime would ignore the row (`classifyRealtimeRow`) and only the heartbeat would notice. Verified (code). The client must never hold one vault key twice.
- The per-account abuse guard refuses an acquire when the account has more than 200 rows with a heartbeat in the last day (`too_many_sessions`). Rows are per vault and device, so this is 200 vault-device pairs. Verified (code). Not reached by any realistic use; assumed safe, not run.

**Optional server additions (not needed now).** A batch RPC, for example `vault_session_heartbeat_many(p_device_id, p_items[])` and a matching release, would let one device beat or release all its vaults in one call under one guard. Effect: new function names only, so iOS and older desktop builds keep calling the per-vault RPCs and see no change; old servers would answer "function not found", so the desktop would need a fallback to per-vault calls. Recommend it only if live suites or production show queued lease calls hurting (for example quit with many vaults). Not proposed for 016.

**iOS and older desktop builds.** Nothing changes on the server, so neither is affected. Both already read device rows with several vaults: iOS parses `vaults` and shows "N vaults open" (`SessionClientParse.swift`, `PlanCopy.swift`); the desktop parses it too (`session-client-parse.ts`). iOS filters Realtime rows by vault key (`SessionRealtime.swift`). Verified (code). iOS behaviour with a live multi-vault desktop is not run here; that is ticket 028.

## What tickets 013, 015 and 016 must do

**013 (registry of open vaults)**
- Key the registry by vault key (the lineage id the lease uses). The server keeps one lease row per vault and device, so the same vault key open twice on one device makes the two copies supersede each other. Refuse a second open of an already-open vault key.
- Keep personal and team vaults in one registry but with their own lock kinds: personal vaults have a server lease; team vaults have an optional cloud lock (non-Team-tier users only) and no lease.

**015 (locking per vault)**
- A per-vault lock releases only that vault's lease (already true on the server, Q2). Do not stop the device's shared Realtime or other vaults' heartbeats.
- A `device_cap` displacement hits every personal vault of the device at once. Treat it as one event: soft-lock each affected vault, show one notice, not one per vault.
- `takeover` and `plan_limit` displacements are per vault. Soft-lock only that vault.

**016 (several vaults open, sync slot and leases)**
- One lease per open personal vault, as today. No schema or `api` change.
- Never send lease calls for many vaults at the same moment. Put all lease calls of the device through one queue with one call in flight (measured: one at a time, 20 vaults, no failures), or at least spread them. This covers resume from sleep, startup auto-unlock of several vaults, and quit.
- Quit: release vaults one after another inside one overall budget. Vaults left over expire after 90 s; say so in the quit code, do not lengthen quit.
- Report busy per vault: count only the sessions and jobs recorded against that vault (ticket 002's session records). Otherwise device lists on desktop and iOS show the count multiplied by the number of open vaults.
- Use one Realtime subscription per device, filtered by `device_id`, and route each row by `vault_key` to its vault's runtime. Today each runtime opens its own socket (`createAppwriteRealtime` opens a new `RealtimeSocket` per subscription), so N vaults mean N sockets each receiving every row. Whether Appwrite limits sockets per user is assumed, not checked.
- Make `VaultLockService` hold one lock and one heartbeat per team vault id (today one timer for all, so a second team vault silently lets the first lock expire). `TeamVaultManager` has the same single `activeVaultId` and must hold several.
- Live suite `sync` with a device holding two personal vaults: include release of one while the other keeps its lease, and a take-over of one by a second device on Free.

## Odd things found outside the question

- `VaultLockService` single-slot timer (Q1) is a real bug as soon as two team vaults open together; today the app cannot open two, so it does not show.
- The lease focus signal reads `getFocusedWindow()`, so a hidden-window app reports `p_active = false` and its `last_active_at` goes stale. Already listed in the rework plan; it matters more with several vaults because the device-cap victim is the least recently active device.
