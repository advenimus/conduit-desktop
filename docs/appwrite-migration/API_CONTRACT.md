# Conduit API on Appwrite: client contract

Every app (desktop, iOS, website) talks to one Appwrite Function, `api`. It takes the same requests
the apps used to send to Supabase (PostgREST tables, RPCs, storage) and enforces the same rules:
the old RLS policies, triggers, SQL functions and storage policies, ported to TypeScript in
`appwrite/src/api/`. Source of truth for behavior: that code and its tests (`appwrite/tests/`).

## Environments

| | Endpoint | Project ID |
|---|---|---|
| Local dev (Docker on the Mac) | `http://localhost:8085/v1` (from a phone on the LAN: `http://<mac-name>.local:8085/v1`) | `conduit-dev` |
| Production | `https://appwrite.cloudwise.ca/v1` | `6acf9d610020fad67ba9` |

Registered platforms in local dev: web `localhost`; Apple `com.conduitapp.ios`, `com.conduitapp.ios.tests`,
`com.conduitapp.ios.uitests`. Mail from local Appwrite lands in Mailpit at `http://localhost:8025`.

## Accounts and sessions

- **User IDs are lowercase UUIDs.** Every table keys users by UUID, so a client that creates an
  account must pass its own ID: `account.create(userId: UUID().uuidString.lowercased(), email, password, name)`.
  Imported Supabase users keep their old UUIDs.
- A new account gets its `user_profiles` row (Free plan) from the `users.*.create` event within a
  second or two. Clients that read the profile right after sign-up should retry briefly on "no row".
- Sign in: `account.createEmailPasswordSession(email, password)`.
- **MFA.** When the account has MFA on, the session is not usable until the second step is done:
  `account.get()` fails with type `user_more_factors_required`. Then `account.listMfaFactors()`
  (`totp`, `email`, `recoveryCode`), `account.createMfaChallenge(factor)`, and
  `account.updateMfaChallenge(challengeId, otp)`. Users imported with an authenticator app start
  with the **email** factor only until they add a new authenticator.
- Email verification and password recovery links come back as `userId` + `secret` query
  parameters; finish with `account.updateVerification` / `account.updateRecovery`.
- A blocked user (suspended) cannot create sessions.
- Sign-out: `account.deleteSession("current")`.

## Calling the api function

Synchronous execution, POST, path `/`, JSON body, as the signed-in user:

```
functions.createExecution(functionId: "api", body: <json>, async: false, path: "/", method: POST,
                          headers: ["content-type": "application/json"])
```

The response is `execution.responseStatusCode` and `execution.responseBody`:

```json
{ "data": <result or null>, "count": <number or null>, "error": null }
{ "data": null, "error": { "code": "42501", "message": "...", "details": null, "hint": null } }
```

Error codes keep their Postgres meaning: `42501` not allowed, `23514` plan or check rule
(`team_full: ...`, `team_inactive: ...`), `23505` duplicate, `23503` missing reference, `23502`
missing value, `22023`/`22P02` bad input, `28000` not signed in, `PGRST116` `.single()` did not get
exactly one row (status 406), `40001` lost a write race eight times in a row (retry later),
`XX000` server bug. Anonymous callers cannot execute the function at all.

A TypeScript client with the supabase-js call shape lives in `appwrite/src/client/index.ts`
(`ConduitDb`: `from().select().eq()...`, `rpc()`, `storage.from()`), with a node-appwrite transport
in `appwrite/src/client/appwrite-transport.ts`. Native clients build the same JSON.

### Table queries

```json
{
  "kind": "query",
  "op": "select" | "insert" | "upsert" | "update" | "delete",
  "table": "vault_entries",
  "select": "*, team:teams ( name )",
  "filters": [{ "column": "vault_id", "op": "eq", "value": "<uuid>" }],
  "order": [{ "column": "created_at", "ascending": false }],
  "limit": 50, "offset": 0,
  "count": "exact", "head": false,
  "single": "one" | "maybe",
  "rows": {} | [{}],
  "values": {},
  "onConflict": "user_id, device_id",
  "ignoreDuplicates": false,
  "key_version": 2,
  "returning": true
}
```

- Filter ops: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in` (value is a list), `is` and `isnot`
  (value `null`, `true` or `false`). Comparisons with NULL never match, as in SQL.
- `select` accepts `*`, a column list, and to-one embeds `alias:table ( cols )` or `table(*)`.
  Embeds: `user_profiles.tier|tiers`, `team_members.team|teams`, `team_invitations.team|teams`,
  `team_vault_members.team_vaults|team_vault`.
- Writes return rows only when `returning` is true (supabase-js: chaining `.select()`).
- When writing an encrypted column of `vault_entries` or `vault_password_history`, including
  clearing it to null, send the vault's current `key_version` at the top level of the request.
  The TypeScript client exposes `.keyVersion(version)`. This applies to insert, update, upsert,
  setting or clearing `deleted_at`, and hard deletion. Other metadata-only writes may omit the field.
  For authenticated clients the version is required even at version one. A mismatched version
  returns HTTP 409 with code `40001` and hint `vault_key_stale`. A missing version on a protected
  write returns `40001` with hint `vault_client_update_required`. Preserve pending edits and upgrade.
- `single: "one"` returns an object or `PGRST116`; `"maybe"` returns an object or null.
- Rows come back with the original column names and types: UUIDs lowercase, timestamps ISO 8601
  UTC (`2026-10-14T12:00:00.000Z`), JSON columns as JSON values.
- A signed-in caller's read, update or delete only ever looks at rows it could be shown: its own
  rows, rows of its teams, or rows of team vaults it has a member row in. Tables a user cannot read
  answer an empty list.
- The caller's email (invitations, audit rows, locks, feedback) is the account address only once
  it is verified; an unverified account has none, so it sees no invitations sent to its address.
- Writes that state who acted take the caller instead of the request: `vault_audit_log.actor_email`,
  `vault_locks.user_email`, `feedback_submissions.user_email` (empty or null without a verified
  address) and `vault_password_history.changed_by` (set on insert, never changed after).
- `team_members` is read only for signed-in callers. An insert or upsert answers `42501`; an update or
  delete matches no rows. Members and roles change through the website's server.
- The owner of a team without a plan still reads the team and the vaults they have a member row in, and
  writes entries there by their vault role. Everything that needs a team member or team admin refuses them.
- A `team_vaults` delete matches only a vault the caller created, on a team they still administer, with no
  row in `vault_entries` or `vault_folders`.
- Columns only the service writes answer `42501` when a signed-in caller changes them: plan, billing,
  trial and abuse columns of `user_profiles` (`stripe_customer_id` included), its `primary_team_id` and `created_at`,
  owner, seat and billing columns of `teams`, and `team_id`, `created_by`, `key_version` and `rotation_pending` of `team_vaults`,
  and `created_at` and `added_by` of `team_vault_members`.
- Team vault links stay inside one vault: an entry's `folder_id`, `parent_entry_id` and
  `credential_id`, a folder's `parent_id`, a folder grant's `folder_id` and a password history
  row's `entry_id` name a row of the same `vault_id`, else `23503`.
- `vault_audit_log` takes from apps only the actions they log themselves (`entry_create`,
  `entry_update`, `entry_delete`, `entry_view`, `folder_*`, `member_*`, `vault_create`,
  `vault_access`, `permission_*`, `invitation_accepted`, `invitation_declined`, `vault_trust_*`);
  `vault_delete`, `invitation_sent` and the `agent_*` switch rows are the server's (`42501`). A row's
  `team_vault_id`, when set, is a vault of its `team_id`.
  A `vault_trust_granted` row is taken only while its team has `agent_trust_allowed` true (`42501`
  otherwise; null counts as off); `vault_trust_removed` is always taken. The server sets `created_at`.
- A `vault_locks` row is written only by a member of the vault, as itself; `expires_at` is cut to
  at most 5 minutes from the server's clock.
- The server sets `status` (`pending`), `created_at` and `expires_at` (ten minutes later) of a new
  `device_auth_requests` row, whatever the app sends. A pending row is updated once, to `approved` or
  `denied` with the two key columns; any other update answers `42501`. A pending row past `expires_at`
  is not shown and not updated.
- `feedback_submissions.log_file_path` and `screenshot_paths` name files under the caller's own
  `<user id>/` folder of `feedback-logs`, else `42501`.
- Invitation emails are stored in lower case. The invited person may only set a pending invitation to
  `declined` (with `responded_at`), any other change of theirs answers `42501`. A team admin's update
  affects 0 rows. The service writes everything else.

### RPCs

```json
{ "kind": "rpc", "fn": "vault_session_acquire", "args": { "p_vault_key": "<uuid>", ... } }
```

| Function | Args | Returns |
|---|---|---|
| `vault_session_peek` | `p_vault_key`, `p_device_id`, `p_platform?`, `p_app_version?` | object or null |
| `vault_session_acquire` | `p_vault_key`, `p_device_id`, `p_session_nonce`, `p_device_name`, `p_platform`, `p_app_version`, `p_file_name`, `p_file_id`, `p_location`, `p_takeover?`, `p_claim?` | object |
| `vault_session_heartbeat` | `p_vault_key`, `p_device_id`, `p_lease_id`, `p_active`, `p_busy?`, `p_flags?`, `p_file_name?`, `p_file_id?`, `p_location?`, `p_written_vv?`, `p_pending?` | object |
| `vault_session_release` | `p_vault_key`, `p_device_id`, `p_lease_id`, `p_written_vv?`, `p_pending?` | null |
| `vault_session_abandon` | `p_vault_key`, `p_device_id`, `p_target_device_id` | null |
| `vault_owner_release` | `p_vault_key` | object |
| `upsert_vault_entry_versioned` | The entry fields, optional `p_credential_id` (omitting it preserves the link) and required `p_key_version` | `[{ success, current_version }]`. Stale vault keys return `40001` with hint `vault_key_stale`. |
| `create_team_vault` | `p_team_id`, `p_name`, optional `p_description`, `p_wrap` for the caller | The new vault row. The creator's admin membership and first key wrap commit together with it. `58000` with hint `vault_team_unavailable` means no vault was made. |
| `add_team_vault_member` | `p_vault_id`, `p_expected_version`, `p_role`, `p_wrap` | `{ team_vault_id, user_id, key_version }` after one guarded membership and wrap transaction. The caller is a vault admin on the team, or the creator of a vault with no members and nothing in it (`42501` otherwise). |
| `remove_team_vault_member` | `p_vault_id`, `p_user_id` | `{ team_vault_id, user_id, key_version }` after removing the member's grants and all key wraps, removing the membership and setting `rotation_pending`. Every other way out of a vault sets `rotation_pending` too. The caller is another vault admin, on the team (`42501` otherwise). |
| `remove_team_member` (service only) | `p_team_id`, `p_member_id`, `p_user_id`, `p_subscription_id`, `p_admin_id` | `{ team_id, user_id, id }`. Requires the exact subscription, membership and current admin for manual removal. Explicit null actor is reserved for verified subscription dissolution. The person moves to Free once they are on no other team and have no subscription of their own; `primary_team_id` has no say. When it names this team it moves to another team the person is on. With no other team it names a team they own, the one it names already or else their newest, and is cleared when they own none. The profile of this team's owner stays as it is, and they keep their vault rows. |
| `reconcile_vault_membership` (service only) | `p_vault_id`, `p_user_id` | `{ team_vault_id, user_id, role }`. Makes the vault's Realtime team match its stored members, for everyone and not only this user, and returns this user's role or null. |
| `finish_team_dissolution` (service only) | `p_team_id`, `p_subscription_id` | `{ team_id, stripe_subscription_id: null }`. Requires an exact subscription match, zero team members and no vault members other than the team's owner. The owner becomes `admin` of the vaults they keep. Refused with `58000` when the vaults' Realtime teams cannot be settled, see below. Expires pending invitations in the same transaction. |
| `rotate_team_vault_key` | `p_vault_id`, `p_expected_version`, `p_wraps`, `p_entries`, `p_history` | `{ key_version }` with the next version. See [Team vault key rotation](#team-vault-key-rotation). |
| `get_team_members_with_email` | `p_team_id` | rows with `user_email`, `user_display_name` |
| `set_team_agent_trust` | `p_team_id`, `p_allowed` (true or false) | `{ team_id, agent_trust_allowed }`. Team admins only (`42501` otherwise); a change writes `agent_trust_allowed` or `agent_trust_blocked` to `vault_audit_log` |
| `set_team_agent_memory` | `p_team_id`, `p_allowed` (true or false) | `{ team_id, agent_memory_allowed }`. Team admins only (`42501` otherwise); a change writes `agent_memory_allowed` or `agent_memory_blocked` to `vault_audit_log`; setting the value it has writes nothing |
| `scheduled_runs_allowed` | none | `{ allowed }`: whether the caller's plan runs scheduled chats (a team member, or a tier with `scheduled_chats_enabled`; a tier without the key refuses). Asked by the desktop before each run |
| `relay_token` | `p_id` (the pairing id) | `{ token, expires_at }`: a relay token for one of the caller's own pairings, in any status, signed by the server's relay key and good for five minutes at the relay only. Its claims are `{u, l, scope: "relay", iat, exp, pairing_allowed, links}`, `links` holding `{ id, host_id }` of that pairing while it is live (active, or pending and not expired) and empty once it is not. Hosts and phones send it as `Authorization: Bearer <token>` to join or cut a link and as `{"type":"refresh","token":...}` on an open one; never the account's JWT (`docs/RELAY.md`, Relay tokens). `P0002` when the pairing was never the caller's, `22023` for an id that is not a UUID, `55000` (503) when the server has no relay key |
| `pairing_allowed` | none | `{ allowed }`: whether the caller's plan includes pairing (the rule relay tokens carry). Asked by the desktop before it serves its paired phones |
| `pairing_start` | `p_host_id` (UUID), `p_host_name` | `{ id, host_id, expires_at, server_now }`: a pending pairing for the caller on that host, lapsing 5 minutes from the server's clock; ends the host's earlier pending pairing. `42501` without pairing in the plan, `22023` for a bad id or name. See `docs/PAIRING.md` |
| `pairing_confirm` | `p_id`, `p_remote_name` (or null) | `{ id, status: 'active' }`: the caller's pending pairing becomes active. `P0001` once its code has expired, `P0002` when it is not the caller's pending pairing |
| `pairing_cancel` | `p_id` | `{ id, status: 'removed' }`: the caller's pending pairing ends. `P0002` when it is not the caller's pending pairing |
| `pairing_remove` | `p_id`, `p_device_name` (or null) | `{ id, status: 'removed' }`: the caller's own pairing, pending or active, ends on any plan; `removed_at` and `removed_from` record when and from which device. Removing again keeps the first record. `P0002` when it is not the caller's pairing, `22023` for a name that is not text |
| `pairing_touch` | `p_id` | `{ id, last_used_at }`: notes the caller's active pairing as used now, unless it was noted less than an hour ago (then the earlier time). `P0002` when it is not the caller's active pairing |
| `pairing_push_register` | `p_id`, `p_device_token` (hex or null), `p_kinds` (array of `needs`, `replied`, `done`) | `{ lookup: { credential, expires_at } \| null }`: keeps where the caller's active pairing takes pushes (null token removes it) and hands back its lookup credential. `P0002` when it is not the caller's active pairing, `22023` for a bad token or kind |
| `push_send` | `p_host_id`, `p_kind` (`needs`, `answered`, `replied`, `done`), `p_request_id` (question kinds) or `p_chat_id` (chat kinds), UUIDs. Optional `p_badge` (whole number 0 to 999, sent as `aps.badge`) and `p_pairing_ids` (array of UUIDs restricting delivery to those eligible pairings). | `{ devices }` counts APNs acceptances after commit. No eligible devices or only expired tokens returns zero. HTTP 503 with `55000` indicates missing APNs configuration or a failed send. For failed sends `error.details` is a JSON string containing the array of failed pairing UUIDs to retry. `42501` indicates a plan without pairing, `54000` the limit of 60 calls per minute, `22023` a bad kind, ID or badge. |
| `rate_limit_hit` (service only) | `p_key`, `p_limit`, `p_window_seconds` (at most 86400) | `{ allowed, remaining, retry_after }` (seconds) |

Answers keep the exact JSON shapes of the old SQL functions (see
`supabase/migrations/20260926150905_personal_vault_session_rpcs.sql` and later). A missing user
session gives `28000`; `vault_session_peek` without a session returns `null`.

### Team vault rollout and recovery

Desktop checks the Team tier's `features.coordinated_vault_admin` before creating a team vault,
adding or removing vault members, changing roles or rotating keys.
Only a fresh, authenticated read of the JSON boolean `true` enables these actions on hosted projects.
Absent, malformed or unreadable flags leave existing vault access and sync available. The loopback
`conduit-dev` preview stack may exercise the coordinated API without changing shared tier data.
This flag is a compatibility check. The API must still authorize every operation.

Leave the flag absent on the compatibility API. Set it using a trusted service only after the
coordinated cutover and checks below. To pause administration, clear it and let in-flight requests
settle before changing the server. Rotation also requires the separate server flag below.

Both flags stay off on the hosted service until a wrapped key proves who made it. That proof must also
name the vault, the key version and the recipient, so it counts for exactly one wrap.

The coordinated API cuts off legacy encrypted writes, including on vaults that have never
rotated. Upgrade all participating clients, including offline devices, before switching to
this API. Keep backups of the data and old key wraps, verify recovery and confirm pending edits
have synced. The personal vault minimum version setting does not enforce team compatibility.
The new clients use the atomic RPCs and surface a missing server operation without falling back
to split writes. A single `p_wrap` uses the same shape as one element of `p_wraps` below.

The old desktop ignores write failures during member removal and may rekey locally before
publishing its new wraps. The coordinated API refuses the old role-only admin preflight and
member-ID-only rotation preflight with `42501` and hint `vault_client_update_required`.
Membership reads such as `user_id, role` remain available. Authenticated callers cannot directly
insert or delete vault memberships or edit wraps. Always verify the removal receipt and the
resulting membership before treating a revocation as complete.

Rotation is off unless the service sets `app_config` key `team_vault_rotation` to the JSON boolean
`true`. The typical disabled response is `55000` with hint `vault_rotation_disabled`. The flag
controls admission to rotation only. To pause, set it to false and let in-flight operations finish.
Before the first rotation, confirm no pending transition and compare the data to the pre-cutover
snapshot before reverting a release. After any rotation keep the version checks and prior wraps
in place, even while paused. Recover with a compatible forward fix. A rollback to unguarded
writers could corrupt data. Reopen clients with an ambiguous reply to determine the active version.

Vault and team membership changes share guards with rotation. Clients never split these writes: they send
one request, and the backend splits it in a safe order when one transaction cannot hold it. Taking someone
off a team works for any number of vaults and always takes at least two parts when they are in one: the vaults
with their live access, then the seat. The vaults go first, each one whole (membership, key wraps, folder
grants and `rotation_pending` together), and the seat and the profile go last. A person with more folder
grants in one vault than a transaction holds loses the membership and the key first; the grants that are left
give no access and go before the seat does. Every part checks the whole request again, under the same guards.
An error on the way means that the person is still on the team, perhaps with fewer vaults. Send the same
request again: it goes on where the last one stopped. Two answers name this case:

- HTTP 503 with `57014` and hint `part_done`: the request took longer than 20 seconds.
- HTTP 503 with `58000`, hint `vault_membership_sync_failed` and "They are still on the team": live access to a
  vault they left could not be settled, so the seat stays.

Taking a vault member out with `remove_team_vault_member` and ending a plan work the same way.
`54000` still means that nothing was changed. It answers a rotation, a role change with too many folder grants
to prune, and one request that takes too many seats or a whole team at once: remove members one by one.

Setting `teams.stripe_subscription_id` to null, by `finish_team_dissolution` or by an update, is refused before
the commit when a vault's Realtime team cannot be settled: the plan stays on the team, and the answer is an
HTTP 503 with `58000`, hint `vault_membership_sync_failed` and "The plan stays on the team". Send it again.
An update is refused the same way with hint `team_has_members` while anyone is still in `team_members` of that
team: take the members out first (`finish_team_dissolution` answers `40001` for this).

For a changed membership, Realtime membership delivery follows the database commit. An HTTP 503 with `58000` and hint
`vault_membership_sync_failed` requires a separate access check. Reread the authoritative membership,
run the service reconciliation RPC for each affected vault, and verify the Realtime grant
was removed before continuing. The RPC accepts no caller-supplied role. If the user was re-added,
inspect the new membership first. Never retry a destructive request against a replacement row
or subscription. For a manual removal the target must differ from the admin and team owner.
Removing a team link preserves an independent personal subscription or a different primary team.

### Team vault key rotation

Only a signed-in administrator of both the team and the vault can rotate a key. The client reads
the current membership and every entry and history row, including soft-deleted rows. It prepares
the next key, wraps and ciphertext locally. No plaintext or unwrapped key goes to the server.

- `p_vault_id` is the vault UUID. `p_expected_version` is its current integer key version.
- `p_wraps` contains exactly one `{ user_id, ephemeral_public_key_b64, encrypted_vek_b64 }`
  per current vault member, including the caller. The ephemeral key is an X25519 SPKI in DER.
  The wrapped key is 60 bytes. Both fields use standard base64.
- `p_entries` contains exactly one `{ id, before, after }` per entry. Both objects include
  `password_encrypted`, `private_key_encrypted`, `totp_secret_encrypted`, `config_encrypted`
  and `tags_encrypted`.
- `p_history` uses the same shape with only `password_encrypted` in each object.
- Each `before` must match the stored values exactly. Each `after` keeps nulls and replaces
  every other value with new base64 ciphertext. The client re-encrypts any sealed memory
  content within the configuration as well. Only the client can validate decryption.

One transaction adds the new wraps, replaces the ciphertext, increments the vault key version
and clears `rotation_pending`. The original authors, timestamps, deletion markers and old wraps
are preserved. The limit is 100 operations, including two guards, one vault update, one wrap per
member and one update per entry or history row with ciphertext. All-null rows still require a
snapshot but cost no write. An oversized rotation returns `54000` before writing anything.
The service refuses malformed snapshots (`22023`), insufficient rights (`42501`) and stale data
or concurrent writes (`40001`). On a conflict, read the vault again before retrying. A changed
key version has the additional hint `vault_key_stale`. Older clients can read their previous wraps
but cannot activate a new key by updating the vault row or stage wraps for a future version.
The desktop never moves a saved copy to a key made on another computer: it keeps the copy, stops
and tells the user to ask a vault admin. Plan for that before the rotation flag is set.

### Storage

```json
{ "kind": "storage", "bucket": "vaults", "action": "upload", "path": "<uid>/<vault>/vault.enc", "body": "<base64>", "upsert": true, "contentType": "application/octet-stream" }
{ "kind": "storage", "bucket": "vaults", "action": "download", "path": "<uid>/manifest.json" }
{ "kind": "storage", "bucket": "vaults", "action": "list", "path": "<uid>/<vault>/backups", "limit": 200, "sortBy": { "column": "created_at", "order": "desc" } }
{ "kind": "storage", "bucket": "vaults", "action": "remove", "paths": ["<uid>/vault.enc"] }
```

- Paths and rules are the old Supabase ones: users touch only `<their uid>/...`; `vaults` writes
  need cloud backup on the plan, an allowed file name, and a free slot (Pro: 25 snapshots per vault,
  10 vaults). `feedback-logs` is upload-only for users.
- `download` returns `{ "body": "<base64>", "contentType": "..." }`; a missing or foreign file is
  error code `404`. `upload` without `upsert` on an existing path is `409`.
- `list` returns direct children like supabase-js: files have `id` and `metadata.size`; folders
  have `id: null`.
- Max file size is 10 MB. Execution bodies are capped near 10 MB of base64, so files over 6 MB skip
  the body. Upload: create the file in bucket `uploads` with the user's session (any ID, default
  permissions), then send `upload` with `"staged": "<fileId>"` instead of `body`; the function checks
  the caller created it, moves the bytes and deletes the staged file. Download: the answer is
  `{ "bucket", "fileId", "contentType" }` with no `body`; fetch
  `GET /storage/buckets/{bucket}/files/{fileId}/download` with the session (the function grants the
  owner read first). Staged files nobody claimed are deleted after an hour.
- A non-2xx execution status is an error even when the body is empty (a crashed or timed-out run).

## Realtime

Subscribe with the Appwrite Realtime client using the user's session. Rows only reach users who may
read them (vault rows: members of that team vault; lease rows: their owner).

| Data | Channel | Query |
|---|---|---|
| Lease rows for this device | `tablesdb.conduit.tables.personal_vault_sessions.rows` | `Query.equal("device_id", [deviceId])` |
| Team vault entries / folders / password history / folder grants / locks | `tablesdb.conduit.tables.<table>.rows` | `Query.equal("vault_id", [vaultId])` |

Realtime payloads are **raw Appwrite rows**, not api-decoded rows:

- The key of single-key tables is `$id` (for example `vault_entries.id` arrives as `$id`).
  `personal_vault_sessions` has a composite key, so its `user_id`, `vault_key`, `device_id` are
  normal fields.
- JSON columns arrive as JSON **strings**: `busy`, `flags`, `written_vv` (sessions), `details`.
  Parse them before use.
- Events: `...rows.<id>.create`, `.update`, `.delete` in `events`.

## Service calls (website and scripts only)

Server code with an API key can call the function as the trusted service by adding the header
`x-conduit-service: <CONDUIT_SERVICE_SECRET>`. Row rules are skipped; triggers still run (seat
limits, membership sync, cleanup). Never ship the API key or the service secret in an app.

## Local test accounts

`/Volumes/SSD Storage/.conduit-dev/appwrite/conduit-dev.env` holds the local admin key and service
secret. `appwrite/tests/live/env.ts` shows how to create a user with a UUID, open a session, wait
for the profile, and set a plan.
