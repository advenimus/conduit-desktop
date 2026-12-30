# Appwrite Backend

Conduit's backend is a self-hosted Appwrite. It is used for **authentication**, **tier-based feature
licensing**, **personal vault device leases and ownership**, **team vaults**, **cloud backups** and
**feedback**. It never holds personal vault content.

It replaced Supabase in October 2026. The old Postgres rules (RLS policies, triggers, SQL functions,
storage policies and pg_cron jobs) were ported to TypeScript, so the apps send the same requests and
get the same answers. The SQL files in `supabase/migrations/` are history now; the Supabase project is
retired after the cutover.

Related docs:

- `docs/appwrite-migration/API_CONTRACT.md`: the request and response format every client uses.
- `docs/appwrite-migration/PHASE_0_SPIKE.md`: what was tested before the move, and why the design looks this way.
- `docs/LOCAL_APPWRITE.md`: the local stack for development.

## Architecture

```
Renderer (React)          Main Process (Node.js)                      Appwrite
────────────────          ──────────────────────                      ────────
authStore.ts ──IPC──►  auth.ts (IPC handlers)
                           │
                           ▼
                     auth-service.ts (AuthService) ──── Account API ──► Auth (sessions, MFA)
                           │
                           ▼
                     ConduitDb (getDb()) ─── function execution ──► `api` function ──► TablesDB `conduit`
                                                                         │               Storage buckets
                     realtime.ts ◄──────── Realtime socket ──────────────┴─── row events
```

All backend calls happen in the **Electron main process**. The renderer talks to it over IPC only.

### The `api` function

There is one Appwrite Function, `api` (Node 22). Its source is `appwrite/src/api/`; the runtime entry
is `appwrite/src/runtime/main.ts`. It has three triggers:

| Trigger | What it does |
|---|---|
| HTTP execution | Takes a PostgREST-style request (`kind: query`, `rpc` or `storage`) and answers `{data, count, error}` with Postgres error codes |
| Events `users.*.create`, `users.*.delete` | A new account gets its Free `user_profiles` row (the old `handle_new_user`). A deleted account replays the old `ON DELETE` rules for every table that pointed at `auth.users` |
| Schedule `0 10 * * *` (daily, 10:00 UTC) | The nightly job (below) |

The function knows three kinds of caller:

- **authenticated**: a signed-in user. Appwrite passes the user ID in `x-appwrite-user-id`. The
  caller's email (`ctx.callerEmail()`, was `auth.email()`) is the account address only once it is
  verified (`runtime/caller.ts`); an unverified account has no email to the rules.
- **service**: server code with an API key that also sends `x-conduit-service: <CONDUIT_SERVICE_SECRET>`.
  Row rules are skipped; triggers still run. Used by the website, the verify harness and scripts.
- **anon**: anything else. Anonymous callers cannot execute the function at all (`execute: ['users']`).

Where the old rules live now:

| Was (Postgres) | Now (`appwrite/src/api/`) |
|---|---|
| RLS policies | `policies.ts` (a missing policy means "deny", as in Postgres) |
| Triggers (column guards, seat limits, membership sync, cleanup) | `triggers.ts` |
| Session RPCs and owner rules | `rpc/sessions.ts` |
| `upsert_vault_entry_versioned`, `get_team_members_with_email` | `rpc/team.ts` |
| `set_team_agent_trust` | `rpc/team-agent-trust.ts` |
| `set_team_agent_memory` | `rpc/team-agent-memory.ts` |
| `scheduled_runs_allowed` | `rpc/scheduled-plan.ts` |
| `relay_token` (new, for devices joining the relay) | `rpc/relay-access.ts` |
| `pairing_allowed` (new, for the desktop host) | `rpc/relay-access.ts` |
| `pairing_start`, `pairing_confirm`, `pairing_cancel`, `pairing_remove`, `pairing_touch` (new, for pairing a phone) | `rpc/pairing.ts` |
| `pairing_push_register`, `push_send` (new, pushes to paired phones) | `rpc/push.ts`, with APNs and the lookup credential in `push/` |
| Minimum app version helpers (`app_version_ok` and friends) | `rpc/versions.ts` |
| `storage.objects` policies | `storage.ts` |
| conduit-backend `POST /api/fingerprint` | `rpc/fingerprint.ts` (`submit_fingerprint` RPC) |
| `feedback-email-notify` edge function, `sync_email_to_resend` | `appwrite/src/runtime/effects.ts` |
| pg_cron jobs | `jobs.ts` and `runtime/main.ts` |

A signed-in caller's read, and the rows an update or delete looks at, are first narrowed in the
database by the table's `scope` in `policies.ts`: the caller's own rows, rows of the caller's teams,
or rows of team vaults the caller has a member row in (invitations: the teams the caller administers,
or the caller's verified address). The row rules then decide each row; a scope only ever leaves out
rows the rules would hide. Tables with no read rule answer an empty list without a read.

`conduit-backend` (Vercel) is retired. The device fingerprint and abuse check is now the
`submit_fingerprint` RPC, which the app calls in the background after each sign-in. It can suspend an
account but never lifts a suspension or changes its reason, and it answers `suspended: true` for an
account that is suspended already. Only the service changes that back.

### Guard revisions (concurrency)

Appwrite transactions do not serialize reads, so a plain "read, check, write" can be raced: in the
spike, 12 of 20 parallel lease requests won against a limit of 1. Every rule that depends on a count or
on another row uses a **guard revision** instead:

1. Each scope (an account, a vault, a team, a user's files in a bucket, a unique key) has rows in the
   internal `guards` table.
2. A write first reads the scope's latest `rev` (`uow.guard(scope)` in `uow.ts`), then reads the state
   the rule needs and checks the rule.
3. It commits one transaction with the real change plus a guard row with a fixed ID, `hash(scope, rev + 1)`.
4. A parallel writer of the same scope tries to create the same guard row, gets a 409, and retries from
   fresh reads (up to 8 times, then error `40001`).

A deletion writes the rows that belong to a row first and the row itself last. One that is too large for a
transaction and stops half way is finished by the same request.

The server reads a single row with a list query on its ID (`AppwriteStore.get` in `store.ts`), not with
Appwrite's own single-row call: that one answers from a row cache, which can still hold the row from before
its last change.

Every writer of a guarded scope must take the guard, or the rule can be broken. Scopes in use include
`vault-acct:<uid>` and `vault-owner:<vault_key>` (leases and ownership), `team:<team_id>` (seats),
`vault:<vault_id>` (versioned entry writes), `files:<bucket>:<uid>` (backup caps) and `uq:...` (unique
columns Appwrite cannot index). Of the guard rows older than a day, the nightly job keeps only the
newest of each scope, and none older than 30 days.

### Realtime and vault teams

Clients subscribe with the Appwrite Realtime client and their own session. Rows reach only users with
read permission on them, so the function writes a read permission on every row of a Realtime table:

| Tables | Read permission | Who receives updates |
|---|---|---|
| `vault_entries`, `vault_folders`, `vault_password_history`, `vault_folder_permissions`, `vault_locks` | `team:<vault_id>` | Members of that team vault |
| `personal_vault_sessions` | `user:<user_id>` | The lease owner |

Each team vault has an Appwrite team with the same ID as the vault (`team:<vault_id>`). The function
makes it before it commits the new `team_vaults` row, and refuses the vault if it cannot (`58000`, hint
`vault_team_unavailable`). When a `team_vault_members` row changes, `syncVaultTeam` in
`appwrite/src/runtime/services.ts` compares the whole Appwrite team with the committed members: anyone
else is removed first, then roles are corrected and missing members added, one membership at a time, until
a pass finds nothing to change. It runs once per vault and request, however many members the request
changed. Members who are already right are not touched. These teams are only for
Realtime permissions, only the function manages them, and no client calls the Teams service. The app's own
teams live in the `teams` table.

The desktop subscribes in `electron/services/backend/realtime.ts`. Payloads are **raw Appwrite rows**:
the key of a single-key table arrives as `$id`, and JSON columns arrive as strings. The code decodes
them before use. Channels and queries are in the API contract.

### Storage via `cloud_files`

Buckets `vaults` (cloud backups) and `feedback-logs` (feedback attachments) hold the bytes under random
Appwrite file IDs. The table `cloud_files` maps each old Supabase path (`<uid>/<vault>/vault.enc`) to its
file ID, owner, size and type, and backs `list`. Clients keep using paths. The path rules are the old
ones: users touch only `<their uid>/...`; `vaults` writes need cloud backup on the plan, an allowed file
name and a free slot; `feedback-logs` is upload-only for users. The largest file through the function is
7 MB. When a `cloud_files` row is removed or replaced, its bytes are deleted after the commit.

### User events

- `users.*.create`: inserts the `user_profiles` row (Free tier, display name from prefs, name or email),
  then adds the email to the Resend segment when `RESEND_CONTACTS_API_KEY` and `RESEND_SEGMENT_ID` are set.
  A profile, an owned team, a seat or a vault membership with that ID that is over a minute older than the account belongs
  to somebody else: the account is blocked, its sessions end, it gets no profile, and the log names it (see
  [Blocked accounts](#blocked-accounts)). An event that comes twice changes nothing.
- `users.*.delete`: deletes or nulls the user's rows the way the old foreign keys did, and frees their files.
  Teams they owned name `_deleted_account` as `owner_id` from then on. Appwrite takes no account ID that starts
  with an underscore, so nobody can be that owner; members, admins and plan stay, and the log names the team
  while it still has a plan, because support has to move it. A team that ended and has no seat and no vault member
  but its owner goes with its vaults, because nobody can open those any more; one that ended with somebody else
  still on it stays and is named in the log once. A vault whose live access cannot be updated does
  not stop the clean-up. The profile goes last but one and the `account_deletion_requests` row last, so an
  unfinished clean-up stays visible and the nightly job finishes it.

New user IDs must be lowercase UUIDs, because every table keys users by UUID. Clients pass their own ID
when creating an account. Imported Supabase users kept their old UUIDs.

### Blocked accounts

A log line `new account <ID> is blocked, because older records have its ID` needs somebody from support. It names the
teams and vaults the older records are about, by ID only:

1. Look in the activity log of those teams for what the account did before it was blocked. All of it stays, for example
   a role it gave somebody. Put back by hand what should not be there.
2. Delete the account in Appwrite. That starts the clean-up of every record with its ID.
3. Does the person still need an account? Give it a new ID. One made again under the old ID can be blocked again.

### Nightly job

Only the function's own daily schedule starts it.

Runs daily at 10:00 UTC, after the server's backup, so what it deletes is always in that night's backup. The backup
starts at 03:30 by the clock of the server ([runbook](appwrite-migration/CUTOVER_RUNBOOK.md)), which is before 10:00 UTC
in every time zone from UTC to six hours behind it. It compares accounts with tables, so its schedule is off during a
restore (same runbook):

- Deletes `vault_audit_log` rows older than 2 years (was `purge_old_audit_logs()`).
- Deletes `personal_vault_sessions` rows whose last heartbeat is older than 30 days (was
  `purge-personal-vault-sessions`).
- Deletes `device_auth_requests` rows older than a day.
- Deletes `pairings` rows that are still `pending` after their code expired. Active and removed pairings stay.
- Makes the check of `users.*.create` again for every open account made after the move of October 2026, whatever its
  age, because that event comes once at most, and blocks what it finds (`accounts_blocked` in the result). An account
  whose profile is not older than itself passed that check, so it stays, also when support gave it an older team.
  With more than 5 in one night it blocks none: the log names the IDs and the result counts them as `accounts_not_blocked`.
  An account that has neither older records nor a profile gets its Free profile now (`profiles_made`). One that cannot
  get it is named in the log and counted as `profiles_not_made`.
- Finishes the clean-up of accounts that are gone, found by a profile, an owned team, a seat or a deletion request
  with their ID. An account is gone only when Appwrite answers `user_not_found` for that ID; when the read fails,
  nothing of it is touched. No new account is started after 14 seconds; the rest follows the next night.
  With more than 5 such accounts in one night, or when Appwrite lists no account at all, it touches none of them:
  the log names the IDs and the result counts them as `accounts_held`. An account it could not ask about counts too.
  `finish-deleted-accounts.ts` (see [Hosted preparation](#hosted-preparation)) does the rest after somebody looked.
- Corrects `user_profiles.is_team_member` where it does not match the seats.
- Compares the Realtime team of every vault with the vault's members and corrects the team, never a row
  (`live_access` in the result). It begins no vault after 20 seconds and takes them in another order every night.
- Logs every team that has a plan and no owner (`owner_id` is `_deleted_account`).
- Before all of these, deletes old guard revisions (see [Guard revisions](#guard-revisions-concurrency)): all that are
  older than 30 days, and of the rest that is older than a day all but the newest of each scope (`guards` in the
  result). An open vault writes one every 30 seconds, so there are thousands a day. The queries go by date, because
  the server's MongoDB does not use the index on `scope`. Its 10 seconds are enough for about 30,000
  rows.
- After them, deletes stored files that are older than an hour and have no `cloud_files` row (an upload that lost a
  race or crashed between its two steps; `orphan_files` in the result).
- When one of these jobs cannot be done, the log says which and the others go on (`jobs_failed` in the result).

The function has 30 seconds for all of it, counted from its start. The guards stop after 10 seconds and the files after
24, whatever is left; `guards_done` and `orphan_files_done` are 0 then and the next night goes on. A run that takes
longer is cut off by Appwrite and shows as failed in the function's executions.

The result is the line `"event":"nightly"` in the log of the execution. Lines the jobs write with `console` can be
missing there, because the runtime gives them to whichever request started last. They are in the log of the container.

## Key Files

| File | Role |
|------|------|
| `appwrite/src/api/` | The `api` function: request handling, rules, triggers, RPCs, storage |
| `appwrite/src/runtime/main.ts` | Function entry: callers, events, schedule |
| `appwrite/src/schema/tables.ts` | Schema as code: tables, columns, indexes, foreign keys, Realtime, buckets |
| `appwrite/src/schema/seed.ts` | Plan tiers and `app_config` rows for new stacks |
| `appwrite/src/client/index.ts` | `ConduitDb`, a client with the supabase-js call shape (`from().select().eq()`, `rpc()`, `storage.from()`) |
| `appwrite/scripts/deploy.ts` | Applies schema, buckets and the function to a project |
| `appwrite/scripts/reconcile-vault-teams.ts` | Reports and, with `--apply`, repairs the Appwrite team of every vault |
| `appwrite/scripts/finish-deleted-accounts.ts` | Reports and, with `--apply`, finishes the clean-up of deleted accounts. Lists the new accounts the nightly job would block, and those to check by hand |
| `appwrite/scripts/import-supabase.ts` | One-time copy of the Supabase project into Appwrite (cutover) |
| `electron/services/auth/auth-service.ts` | Desktop auth: session handoff, persistence, profile fetch, JWT, `getDb()` |
| `electron/services/backend/conduit-db.ts` | Copy of `appwrite/src/client/index.ts` for the main process |
| `electron/services/backend/transport.ts` | Sends `ConduitDb` requests as function executions |
| `electron/services/backend/realtime.ts` | Appwrite Realtime in Node, raw rows decoded |
| `electron/services/env-config.ts` | Endpoint, project and website URL per environment |
| `electron/services/vault-session/session-client.ts` | Typed, validated wrappers of the session RPCs |
| `electron/services/vault-session/host-electron-appwrite.ts` | RPC caller with a hard timeout, and the own-row Realtime subscription on `personal_vault_sessions` |
| `electron/ipc/auth.ts` | Auth IPC handlers |
| `electron/main.ts` | `conduit://` protocol registration and deep link parsing |
| `src/stores/authStore.ts` | Zustand store, frontend auth state |
| `src/lib/tier.ts` | `canAccessFeature()` and `getFeatureLimit()` |

`electron/services/backend/conduit-db.ts` must stay a copy of `appwrite/src/client/index.ts`. Change both together.

## Environments

| | Endpoint | Project ID | Website |
|---|---|---|---|
| Preview (dev) | `http://localhost:8085/v1` | `conduit-dev` | `http://localhost:3000` |
| Production | `https://appwrite.cloudwise.ca/v1` | `6acf9d610020fad67ba9` | `https://conduitdesktop.com` |

`CONDUIT_ENV` picks the environment (`electron/services/env-config.ts`). Unpackaged preview builds also
read `CONDUIT_DEV_APPWRITE_ENDPOINT` (loopback URLs only; the verify harness uses it for its offline
proxy) and `CONDUIT_DEV_APPWRITE_PROJECT`. Packaged builds ignore both. The endpoint and project ID are
public; only the API key and the service secret are secret.

## Authentication

### Sign-in and sign-up

The website signs the user in. The app never sees a password.

1. The app opens the website's sign-in or sign-up page (`auth_open_login`, `auth_open_signup`), adding
   `state=<random>` to the address and noting the time.
2. The website runs the password step and the MFA step, then hands the verified Appwrite session to the
   app: `conduit://auth/callback#user_id=<id>&session=<secret>&state=<state>`. The website forgets
   that session. It keeps the `state` from step 1 in a cookie next to the session it is about to hand
   over and echoes it in the fragment. A link from a browser that did not start the sign-in (for
   example the confirmation email opened elsewhere) has no `state`.
3. `main.ts` parses the link and calls `AuthService.handleDeepLinkSession(userId, secret, state)`.
4. The service checks the session belongs to that user and reads its expiry, without making it the
   app's session yet (`sign-in-handoff.ts` decides the rest):
   - a `state` the app never gave out: refused;
   - the state of a sign-in the app opened in the last 10 minutes, and no other account signed in:
     adopted;
   - otherwise (no `state`, an older sign-in, another account signed in) the app asks "Sign in to Conduit as (email)?", naming the account it replaces, and
     adopts only on Sign In.

   Any web page can open a `conduit://` link, so a link the app did not ask for never switches the
   account silently.
5. In production an account without MFA (`user.mfa` false) is signed out with "Two-factor
   authentication is now required". A local stack skips this rule.
6. The profile with its tier is fetched, the session is saved, and the fingerprint check runs in the background.

A session the website created with a one-time token would ask for MFA again, which is why the website
hands over the session it already verified (see the Phase 0 notes).

### App startup (session restore)

1. `App.tsx` calls `useAuthStore.initialize()`; IPC `auth_initialize` runs `AuthService.initialize()`.
2. It loads the encrypted session file and calls `account.get()` (10 s timeout).
3. On success it builds the full auth state with the profile.
4. Offline, or on a network error: it uses the cached state while the session has not expired, or while
   a cached tier is still valid.
5. A 401 or 403 deletes the saved session; the user signs in again.
6. `user_more_factors_required` shows the MFA prompt.

### Sign out

`AuthService.signOut()` deletes the current Appwrite session (failures are logged and ignored), deletes
the session file, clears the state and notifies the renderer (`auth:state-changed`).

### Calls to the website API

Calls to the website's API carry a short-lived Appwrite JWT (`getAccessToken()`, reused for 10 minutes).
The website checks it server-side.

### Session persistence

**File:** `{dataDir}/conduit-auth-session.enc`, for example
`~/Library/Application Support/conduit/conduit/conduit-auth-session.enc` in production.

**Encryption:** Electron's `safeStorage`.

**Stored data:** `session_secret`, `expire` (ISO time or null) and `user` (`id`, `email`,
`email_confirmed_at`, `created_at`).

## Data access

Code in the main process calls `authService.getDb()`, a `ConduitDb` with the supabase-js call shape:

```typescript
const { data, error } = await authService.getDb()
  .from('user_profiles')
  .select(`
    id, display_name, tier_id, is_team_member, created_at, updated_at,
    subscription_status, trial_ends_at, has_used_trial,
    tier:tiers ( name, display_name, features )
  `)
  .eq('id', user.id)
  .single();
```

Each call becomes one synchronous execution of the `api` function as the signed-in user. Signed out,
every call answers `28000` (not signed in). Supported filters, embeds, RPCs and storage actions are
listed in the API contract.

## Tier System

Feature access is checked with two functions in `src/lib/tier.ts`:

```typescript
canAccessFeature(profile, 'mcp_enabled')    // → boolean
getFeatureLimit(profile, 'max_connections')  // → number (-1 = unlimited)
```

**Resolution order:**
1. No profile → `false` / `0`
2. Check `profile.tier.features[featureName]`: truthy = enabled, number = limit

`is_team_member` is used only for team-specific UI (vault sections, onboarding routing), not for
feature gating. Tier data is managed server-side only (no upgrade or downgrade UI in the app).

## Tables

The schema is `appwrite/src/schema/tables.ts`, ported from the production Postgres schema on
2026-10-14. Column names, defaults, allowed values and foreign keys match Postgres. A table with a
single key column stores it as the row's `$id`. "User" below means the Appwrite user (was `auth.users`).

| Table | Key | Purpose |
|---|---|---|
| `tiers` | `id` | Plans and their `features` |
| `app_config` | `key` | Server settings, no client access |
| `user_profiles` | `id` | One row per user: plan, billing, trial, abuse fields |
| `teams`, `team_members`, `team_invitations` | `id` | Teams, seats and invitations |
| `team_vaults`, `team_vault_members`, `vault_key_wraps` | `id` | Shared vaults, their members and wrapped keys |
| `vault_entries`, `vault_folders`, `vault_password_history`, `vault_folder_permissions` | `id` | Team vault content (encrypted client-side) and folder grants |
| `vault_audit_log` | `id` | Team vault audit trail |
| `vault_locks` | `vault_id` | Pro exclusive locks on team vaults |
| `user_public_keys`, `user_key_backups`, `device_auth_requests` | `id` / `user_id` | Device keys, key backup, device approval |
| `feedback_submissions` | `id` | Bug reports and feedback (emailed through Resend). `user_email` is the sender's verified email, set by the server; attached files must be in the sender's own `<user id>/` folder of `feedback-logs` |
| `personal_vault_sessions` | `user_id, vault_key, device_id` | Personal vault device leases |
| `personal_vault_owners` | `vault_key` | Who owns a personal vault, grace and release |
| `personal_vault_guest_grace` | `account_lo, account_hi` | Grace start per pair of accounts |
| `device_fingerprints`, `abuse_flags` | `id` | Fingerprint and abuse check |
| `cloud_files` | `bucket, path` | Path to file ID map for the storage buckets |
| `pairings` | `id` | Phones paired to a host: the link id the relay routes by, its host, the host and phone names (labels only) and status (`pending` until the code is confirmed, then `active`, or `removed`; a pending row whose code lapsed is deleted by the nightly job), when it was last used (written at most once an hour), and for a removed one when and from which device. Owners read their own rows; writes go only through `pairing_start`, `pairing_confirm`, `pairing_cancel`, `pairing_remove` and `pairing_touch` |
| `pairing_push` | `pairing_id` | Where a paired phone takes pushes for one pairing: its APNs device token and the kinds it wants. No client reads or writes it; written only by `pairing_push_register`, read by `push_send`, dropped with the pairing, when APNs no longer takes the token, and when another account registers the same token (a device token belongs to one account) |
| `guards` | internal | Guard revisions; never exposed to clients |

### `user_profiles`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key, matches the Appwrite user ID |
| `display_name` | text | Nullable |
| `tier_id` | UUID | Points to `tiers.id`, nullable |
| `is_team_member` | boolean | Team membership flag (UI and team vault logic only) |
| `primary_team_id` | UUID | Points to `teams.id`, nullable. The team the apps show first, set by the service. No rule about plans or access reads it. When the person leaves the team it names, it moves to another team they are on. The owner of a team that ended keeps it when they are on no other, because desktop 1.0.0 lists the vaults of this team only |
| `has_used_trial` | boolean | `true` once any trial starts, never reverted. Prevents re-trials |
| `trial_ends_at` | datetime | Stripe trial end for the UI countdown. Cleared on conversion or cancel |
| `subscription_status` | text | `none`, `active`, `trialing`, `past_due`, `canceled` |
| `created_at`, `updated_at` | datetime | |

**Column guard.** Users may update their own row, but `triggers.ts` rejects any user change to plan,
billing (`stripe_customer_id` included, also while it is null), trial and abuse columns and to
`primary_team_id` with `42501 protected column`. Users may still change `display_name`. Service calls
(checkout, Stripe webhook, team routes) are unaffected. `teams` has the same guard for its owner, seat and billing columns, `agent_trust_allowed` and `agent_memory_allowed`.

`user_profiles` has no `email` column. Email lives on the Appwrite user. For member emails use the
`get_team_members_with_email` RPC.

### `tiers`
| Column | Type | Notes |
|--------|------|-------|
| `name` | text | Internal identifier (`free`, `pro`, `team`) |
| `display_name` | text | Shown in UI |
| `features` | json | Feature flags and limits, see below |

#### Current `features` shape (production, 2026-10-14)

| Flag | Type | Free | Pro | Team |
|------|------|------|-----|------|
| `max_connections` | number | -1 | -1 | -1 |
| `cli_agents_enabled` | bool | true | true | true |
| `mcp_enabled` | bool | true | true | true |
| `mcp_daily_quota` | number | -1 | -1 | -1 |
| `cloud_sync_enabled` | bool | false | true | true |
| `vault_max_open_devices` | number | 1 | -1 | -1 |
| `personal_sync` | text | `on` | `on` | `on` |
| `backup_retention_days` | number | 1 | 14 | 180 |
| `max_cloud_backups` | number | 3 | 25 | -1 |
| `max_cloud_backup_vaults` | number | 0 | 10 | -1 |
| `account_max_active_devices` | number | 5 | 5 | 5 |
| `shared_vaults` | bool | false | false | true |
| `chat_cloud_sync_enabled` | bool | false | true | true |
| `beta_features_enabled` | bool | false | false | true |
| `scheduled_chats_enabled` | bool | false | true | true |
| `pairing_enabled` | bool | false | true | true |
| `is_per_seat` | bool | - | - | true |

`password_history_limit` is not set on any live tier; `src/lib/tier.ts` falls back to 3 for Free and
unlimited for Pro and Team. The same values are in `appwrite/src/schema/seed.ts` for new stacks.

Notes:
- `-1` = unlimited for numeric limits
- `mcp_daily_quota` is retired. It stays `-1` on every tier because MCP builds before the removal cap at 50/day when the key is missing
- `scheduled_chats_enabled` gates scheduled chat runs through `scheduled_runs_allowed`; a tier without the key refuses, so production's tier rows need it (Free false, Pro and Team true) before a desktop release with scheduled chats
- `pairing_enabled` gates phones paired to a desktop: each relay token (`relay_token`) carries it, the relay checks it on every join and fresh token, the desktop asks `pairing_allowed` before it serves them, and a tier without the key refuses, so production's tier rows need it (Free false, Pro and Team true) before the relay goes live
- `cloud_sync_enabled` means whole-file **cloud backup**. The name is kept for older clients; it does not gate multi-device sync
- `vault_max_open_devices`: how many devices may have one personal vault open (unlocked) at once. Free is `1`. Setting Free to `-1` turns enforcement off without a client release. Team members always get `-1` server-side (`is_team_member`)
- `account_max_active_devices` (plan enforcement, `docs/PLAN_ENFORCEMENT.md` 2.4): devices with any personal vault open at once, per account. `-1` means no cap; a missing key uses `app_config.account_max_active_devices_fallback` (5). Team vaults do not count. The desktop reads it for display only
- `max_cloud_backups` counts snapshots per vault folder; `max_cloud_backup_vaults` counts vault folders per account (plan enforcement 2.9). `storage.ts` enforces the plan, the file names and both caps on every `vaults` upload
- `personal_sync`: `on` or `paused`. Kill switch for the personal sync engine; `paused` stops merging and publishing, and every edit stays in the device's working copy
- The merge engine itself is not gated by plan. See `docs/MULTI_DEVICE_SYNC.md` section 8
- `chat_cloud_sync_enabled` is no longer read by the app (the in-app chat history layer was removed)

### `app_config` (server settings, no client access)

A key/value table read only by the function (`docs/PLAN_ENFORCEMENT.md` 2.2). Changing a row needs no
client release.

| Key | Default | Meaning |
|-----|---------|---------|
| `min_app_version` | `{"desktop": "0.0.0", "ios": "0.0.0"}` | Minimum app version per platform group. `0.0.0` turns the check off. Below it, the lease RPCs answer `update_required` and the app shows "Update required" |
| `vault_share_grace_days` | `14` | How long another account may use a vault (per vault and per pair of accounts) |
| `vault_release_cooldown_days` | `7` | How long after becoming owner an account can release a vault (`0` turns it off) |
| `account_max_active_devices_fallback` | `5` | Device cap when the tier has no `account_max_active_devices` |

To change a value, edit the row in the console (database `conduit`, table `app_config`, column `value`
holds JSON text), or update it through the function as the service:
`db.from('app_config').update({ value: { desktop: '0.19.0', ios: '0.0.0' } }).eq('key', 'min_app_version')`.

### Team and shared vault tables

#### `teams`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `name` | text | Team display name |
| `slug` | text | Unique URL-friendly identifier |
| `owner_id` | UUID | The owning user, or `_deleted_account` once their account is deleted |
| `stripe_subscription_id` | text | The plan the team is paid with, unique: a second team with it gets `23505` on `teams_stripe_subscription_id_key`. Null for a team without a plan, any number of them |
| `stripe_customer_id` | text | Nullable |
| `max_seats` | integer | Default 5 |
| `created_at`, `updated_at` | datetime | |
| `agent_trust_allowed` | boolean | Whether members may make the team's vaults trusted vaults for agents. Default false; null (teams made before the column) means false. Changed only through `set_team_agent_trust` |
| `agent_memory_allowed` | boolean | Whether members' agents may save team memories ("Agents can save team memories"). Default true; null (teams made before the column) means true. Changed only through `set_team_agent_memory` |

#### `team_members`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `team_id` | UUID | Points to `teams.id` (cascade delete) |
| `user_id` | UUID | The member (cascade delete) |
| `role` | text | `admin` or `member` |
| `joined_at` | datetime | |

Unique on `(team_id, user_id)`. People only read this table, and only for their own teams: the website's
server adds and removes members and changes roles with the service role, because each of these also moves
plans and billing.

A trigger keeps `user_profiles.is_team_member` in step on insert and delete. It does not touch `tier_id`:
whoever deletes a member row also sets the plan. `remove_team_member` writes both in the same transaction. It
moves the person to Free once they are on no other team and have no subscription of their own, whatever
`primary_team_id` says.

The seat limit is checked under the `team:<team_id>` guard; a team without a `stripe_subscription_id`
refuses new members. Removing a member drops their vault rights in that team and flags key rotation. The
vaults always go first, in a commit of their own or in several (`uow.stageFirst`, `uow.sendFirstAlone`), and
their Realtime teams follow. Then the request runs again from the top, checks included, until the last part
takes the seat and the profile. Whoever is not in a vault any more but still in its Realtime team is taken out
before the seat goes, and when that fails the seat stays, so the same request can finish it. A request gets no new part after
20 seconds and answers `57014`; the next one goes on from there. Deleting an account does the same, vaults and
seats first, then its other rows.

**When a team ends**, every member row goes and `teams.stripe_subscription_id` becomes null. Members lose the
team's vaults. The owner (`teams.owner_id`) keeps the vaults they were already in, with their key, because no
other copy of the key exists; a vault they were never in stays closed to them. They become `admin` of the vaults
they keep and their folder grants there go, because nobody else is left to change their role. One rule decides
who may hold vaults of a team, `Ctx.vaultHolders`: its members and its owner. Every policy about a vault's rows
asks `Ctx.vaultRole`, which applies it. Who is in a vault, with which role, key and folder grants, is changed
only by a vault admin who is on the team (`Ctx.managesVault`), so an owner without a seat uses the vault and
changes nobody's access to it, in a living team too. When `owner_id` changes, the Realtime teams of the vaults that
the old or the new owner is in follow; the vault rows of both stay. Everything else still asks for a
member row, so the owner of an ended team has no plan from it and cannot make, rename, delete or rekey a
vault, add anyone, rename the team, or read its audit log, members or invitations. When the team gets a plan
again and the owner is back in `team_members`, the old vaults can be shared again.

The plan is released last. A `teams` hook runs whenever `stripe_subscription_id` goes from a value to null,
whoever writes it. It refuses the change (`58000`, hint `team_has_members`) while anyone still has a
`team_members` row of that team, before it touches a vault. Then it settles the Realtime team of every vault of
that team and refuses the change (`58000`, hint `vault_membership_sync_failed`) when one cannot be settled. Both
times the plan stays on the team, and the caller tries again.

When one plan takes the place of another, the owner becomes `admin` only of the vaults they are in that have no
admin with a seat, and their folder grants there go. Nothing else changes, and nothing refuses the new plan.

#### `team_invitations`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `team_id` | UUID | Points to `teams.id` (cascade delete) |
| `email` | text | Invited user's email |
| `invited_by` | UUID | The inviting user |
| `role` | text | `admin` or `member` |
| `status` | text | `pending`, `accepted`, `declined` or `expired` |
| `token` | text | Unique invitation token |
| `expires_at` | datetime | Default 7 days from creation |
| `created_at`, `responded_at` | datetime | `responded_at` nullable |

Emails are stored in lower case. Team admins read their team's invitations. The invitee (matched on the
account's verified email) reads theirs and may only decline a pending one (`status` and `responded_at`), as
the desktop app does. The service writes everything else: the website's team routes invite, accept, revoke
and set the `role`.

#### `user_public_keys`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `user_id` | UUID | Cascade delete |
| `device_id` | text | Stable device identifier |
| `device_name` | text | Nullable |
| `public_key_b64` | text | X25519 public key (base64) |
| `key_type` | text | Default `x25519` |
| `is_active` | boolean | Default true |
| `created_at` | datetime | |

Unique on `(user_id, device_id)`.

The server only stores these keys; the desktop decides which key a vault key is wrapped to. It wraps
your own copy to your own identity key, never to a key the server lists for you. Another person's key
is pinned on the computer once the user compared its safety number (sealed by the OS key store, per
signed-in account, `identity-pins-<account hash>.sealed`): by adding the person to a vault, or with
Trust key in the vault's Members. Adding someone uses a key seen for the first time only when its
safety number is the one the user was shown. A wrap to any other key for
that person is refused with a notice naming them, until the user compares the new safety number with
them and trusts it. The name and the email on screen during the comparison are pinned with the key. When
the server lists the person under another name or email, the app shows both and uses the key again only
after a new comparison; a pin saved without a name asks once. The names stand beside the keys in the pin
file (`people`), so older files still load. A rotation wraps only to pinned keys, for the names, emails
and safety numbers the user was shown and said yes to: it stops before anything is sent when the members
or what is pinned for them are no longer those, and names every member not compared yet. A person who lists several active keys and has none pinned gets the
newest one, and its safety number is the one shown. The safety number is
`SHA-256("conduit-identity-fingerprint-v1" || public key DER)`, first 100 bits in Crockford base32,
shown as five groups of four. Opening a vault wraps it to nobody: team admins not yet in it are added
by a vault admin from the vault's Members. The person added gets the key the vault is open with on the
admin's computer, so the vault must be open there, at the server's key version.

A computer's saved copy of a team vault (`team-vaults/<id>.conduit`) keeps the key it has. It is opened
with the vault's current key. When the vault moved to another key, or no key opens the copy, opening stops
with "The key of this vault changed. Your saved copy is kept. Ask a vault admin before you go on." When only
the earlier keys cannot be read, it stops with "The earlier keys of this vault couldn't be read. Your saved
copy is kept. Try again." Both times the copy stays locked and as it is, sync does not start and nothing is
uploaded. No server setting changes this. Keep the file: it is what the vault's key is checked against.
The computer that rotates a key moves its own copy. Before it sends the rotation it notes the account,
the present key and the new key (as fingerprints) inside the copy, sealed with the present key; without
that note nothing is sent. After a lost reply the copy moves only for that account, from exactly that
key to exactly that new key. Several tries from the same key are all kept until one is used. A refused
try is taken off again, and a confirmed rotation clears them all.

#### `user_key_backups`
| Column | Type | Notes |
|--------|------|-------|
| `user_id` | UUID | Key, cascade delete |
| `encrypted_private_key_b64` | text | Recovery-passphrase-encrypted private key |
| `kdf_salt_b64` | text | PBKDF2 salt |
| `kdf_algorithm` | text | `pbkdf2-sha256-600k-code140`: the passphrase is a recovery code (7 groups of 4 lowercase Crockford base32 symbols joined by `-`, the form the key is derived from; an app that takes the text as typed, like iOS 1.2, opens it when it is typed as shown). `pbkdf2-sha256-600k` (the default): an older 6-word passphrase; apps offer a new one |
| `created_at` | datetime | |

#### `device_auth_requests`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `user_id` | UUID | |
| `requesting_device_id`, `requesting_device_name` | text | |
| `requesting_public_key_b64` | text | Temporary X25519 public key |
| `status` | text | `pending`, `approved`, `denied` or `expired` |
| `encrypted_private_key_b64`, `ephemeral_public_key_b64` | text | Nullable, set on approval |
| `created_at` | datetime | Set by the server |
| `expires_at` | datetime | Set by the server, ten minutes after `created_at` |

A new request is `pending`, whatever status or times the app sends. It is answered once: an update goes only from
`pending` to `approved` or `denied` and changes nothing but the two key columns beside it (`42501` otherwise). The
nightly job deletes requests older than a day.

Both devices show a code for the request:
`SHA-256("conduit-device-auth-code-v1\n" || request id || "\n" || requesting_public_key_b64)`, first
60 bits in Crockford base32, shown as three groups of four. The new device names its own request: it
makes the id, computes the code from that id and the key it made, and stops when the server answers with
another id. The approving device computes the code from the row it read and sends the identity key only
when the user types the same code (case, spaces and dashes ignored; O, I and L read as 0, 1 and 1).

A request lasts ten minutes. The new device drops its temporary key then, and the approving device
counts from the moment it first saw the request, by its own clock. Both say that the request ran out. The
server shows a pending request, and takes an answer to it, only until `expires_at` by its own clock, so the
apps compare that time with no clock of their own.

The new device keeps the identity key it receives in memory and shows its safety number, for the user to
compare with Settings > Team on the other device. Only after a yes does it register its public key and
store the identity key. A no, or ten minutes without an answer, throws the key away.

#### `team_vaults`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key. Also the ID of the vault's Appwrite team (Realtime) |
| `team_id` | UUID | Points to `teams.id` (cascade delete) |
| `name` | text | Vault display name |
| `description` | text | Nullable |
| `created_by` | UUID | Set once, by the server. A vault with no members and nothing in it can only be entered by its creator |
| `key_version` | integer | Current VEK version, default 1 |
| `rotation_pending` | boolean | True when someone who was in the vault left it, whichever way, and the VEK needs rotation |
| `created_at`, `updated_at` | datetime | |

Team admins create and rename vaults. Only the vault's creator may delete one, while they are still a team
admin and it has no entries, folders or password history (soft-deleted rows count). Desktop 0.18 does this when creating a
vault fails halfway. A vault is shown to everyone on its team and to anyone with a role in it.

#### `vault_key_wraps`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `team_vault_id` | UUID | Points to `team_vaults.id` (cascade delete) |
| `user_id` | UUID | Cascade delete |
| `ephemeral_public_key_b64` | text | ECIES ephemeral public key |
| `encrypted_vek_b64` | text | VEK encrypted with the wrapping key |
| `key_version` | integer | Must match `team_vaults.key_version` |
| `created_at` | datetime | |

Unique on `(team_vault_id, user_id, key_version)`.

#### `team_vault_members`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `team_vault_id` | UUID | Points to `team_vaults.id` (cascade delete) |
| `user_id` | UUID | Cascade delete |
| `role` | text | `admin`, `editor` or `viewer` |
| `added_by` | UUID | Nullable |
| `created_at` | datetime | |

Unique on `(team_vault_id, user_id)`. Every change syncs the user's membership in the vault's Appwrite team.

#### `vault_entries` (cloud-synced, Realtime)
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `vault_id` | UUID | Team vault ID |
| `name` | text | Entry display name |
| `entry_type` | text | `ssh`, `rdp`, `vnc`, `web`, `credential` and the other entry types |
| `folder_id` | UUID | Points to `vault_folders.id`, nullable |
| `sort_order` | integer | Default 0 |
| `host`, `port`, `username`, `domain` | text / integer | Nullable |
| `password_encrypted`, `private_key_encrypted`, `config_encrypted`, `tags_encrypted` | text | Base64, encrypted with the VEK client-side |
| `is_favorite` | boolean | Default false |
| `version` | integer | Optimistic concurrency version, default 1 |
| `updated_by` | UUID | |
| `deleted_at` | datetime | Soft delete, nullable |
| `created_at`, `updated_at` | datetime | |

Writes go through `upsert_vault_entry_versioned` (version-checked insert or update, 23 arguments).
`folder_id`, `parent_entry_id` and `credential_id` name rows of the same vault (`23503` otherwise).

#### `vault_folders` (cloud-synced, Realtime)
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `vault_id` | UUID | Team vault ID |
| `name` | text | Folder display name |
| `parent_id` | UUID | Parent folder, nullable |
| `sort_order` | integer | Default 0 |
| `icon`, `color` | text | Nullable |
| `version` | integer | Default 1 |
| `updated_by` | UUID | |
| `deleted_at` | datetime | Soft delete, nullable |
| `created_at`, `updated_at` | datetime | |

Rules: select = any vault member; insert = editor and admin, into a parent folder they may write;
update = editor and admin who may write the folder itself (its grant or its nearest ancestor's), and
a move only into a folder they may write; delete = admin only. `parent_id` names a folder of the same
vault.

#### `vault_password_history` (cloud-synced, Realtime)
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `vault_id` | UUID | Team vault ID |
| `entry_id` | UUID | Entry whose password changed |
| `username` | text | Username at the time of the change, nullable |
| `password_encrypted` | text | VEK-encrypted old password, nullable |
| `changed_at` | datetime | When the change happened |
| `changed_by` | UUID | The caller who wrote the row; set on insert, never changed after |
| `deleted_at` | datetime | Soft delete, nullable |
| `created_at` | datetime | |

Rules: select = any vault member; insert and update = editor and admin who may write the entry's
folder; delete = admin only. `entry_id`, when that entry exists, is an entry of the same vault.

#### `vault_folder_permissions` (Realtime)
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `vault_id` | UUID | Team vault ID |
| `folder_id` | UUID | Points to `vault_folders.id` (cascade delete) |
| `user_id` | UUID | Cascade delete |
| `role` | text | `admin`, `editor` or `viewer` |
| `granted_by` | UUID | Nullable |
| `created_at` | datetime | |

Unique on `(vault_id, folder_id, user_id)`. A folder grant (or the nearest ancestor's) can only lower
the vault role, never raise it (`folderRole()` in `policies.ts`, was `user_can_access_folder`). With no
grants in a vault, every member has their vault role everywhere.

#### `vault_audit_log`
| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | Key |
| `team_id` | UUID | Points to `teams.id` (cascade delete) |
| `team_vault_id` | UUID | Points to `team_vaults.id` (set null on delete), nullable |
| `actor_id` | UUID | Must be the caller. A member writes their own rows, with only the actions the apps log themselves; `vault_delete`, `invitation_sent` and the switch actions (`agent_trust_*`, `agent_memory_*`, written by `set_team_agent_trust` and `set_team_agent_memory`) come only from the server |
| `actor_email` | text | The actor's verified email at the time, set by the server (empty without one) |
| `action` | text | One of: `entry_create`, `entry_update`, `entry_delete`, `entry_view`, `password_changed`, `password_history_delete`, `folder_create`, `folder_update`, `folder_delete`, `member_add`, `member_remove`, `member_role_change`, `vault_create`, `vault_delete`, `vault_access`, `permission_grant`, `permission_revoke`, `invitation_sent`, `invitation_accepted`, `invitation_declined`, `agent_trust_allowed`, `agent_trust_blocked`, `vault_trust_granted`, `vault_trust_removed`, `agent_memory_allowed`, `agent_memory_blocked` |
| `target_type`, `target_id`, `target_name` | text | Nullable |
| `details` | json | Default `{}` |
| `created_at` | datetime | The server's time |

Readable only by team admins. Any team member may insert; a `team_vault_id` must be a vault of the row's team. A `vault_trust_granted` row is refused (`42501`) unless the team's `agent_trust_allowed` is true; `vault_trust_removed` is always accepted. Rows older than 2 years are deleted by the nightly job.

#### `vault_locks` (Realtime)
| Column | Type | Notes |
|--------|------|-------|
| `vault_id` | UUID | Key |
| `locked_by` | UUID | |
| `locked_at` | datetime | |
| `expires_at` | datetime | Lock time limit (60 s), extended by heartbeat |
| `device_id` | text | Nullable |
| `user_email` | text | The holder's verified email, set by the server; nullable, shown in the lock dialog |

Pro users take exclusive locks (60 s limit, 30 s heartbeat). Team plan users skip locking. Only a
member of the vault takes or renews its lock, as itself; the server cuts `expires_at` to at most
5 minutes ahead. Anyone may delete an expired lock.

### RPCs

| Function | Purpose |
|----------|---------|
| `vault_session_peek`, `_acquire`, `_heartbeat`, `_release`, `_abandon` | Personal vault leases (below) |
| `vault_owner_release` | Release a personal vault's ownership (`docs/PLAN_ENFORCEMENT.md`) |
| `upsert_vault_entry_versioned(...)` | A team vault entry write must match the current key version via `p_key_version` (default 1). Direct encrypted entry and history writes use the top-level query field `key_version`. |
| `rotate_team_vault_key(p_vault_id, p_expected_version, p_wraps, p_entries, p_history)` | A team and vault admin replaces all ciphertext and publishes the new wraps and version in one transaction. See the [snapshot requirements and 100-operation limit](appwrite-migration/API_CONTRACT.md#team-vault-key-rotation). |
| `get_team_members_with_email(p_team_id)` | Team members with email and display name |
| `set_team_agent_trust(p_team_id, p_allowed)` | A team admin allows or blocks agent trust for the team's vaults; each change goes to the team audit log |
| `set_team_agent_memory(p_team_id, p_allowed)` | A team admin lets members' agents save team memories or stops them; each change goes to the team audit log |
| `scheduled_runs_allowed()` | `{ allowed }`: whether the caller's plan runs scheduled chats (a team member, or a tier with `scheduled_chats_enabled`). The desktop asks before each run |
| `relay_token(p_id)` | `{ token, expires_at }`: a relay token for the caller's own pairing `p_id`, in any status, good for five minutes at the relay only (`docs/RELAY.md`, Relay tokens). It says whether the caller's plan includes pairing (a team member, or a tier with `pairing_enabled`) and lists the link with its host while it is live (active, or pending with its code not expired). Hosts and phones mint one to join or refresh a link and to ask the relay to cut a removed one; the relay is never shown the account's session. `P0002` for a pairing that was never the caller's, `22023` for a malformed id, `55000` (503) when the server has no relay signing key |
| `pairing_allowed()` | `{ allowed }`: whether the caller's plan includes pairing, by the rule relay tokens carry. The desktop asks before it serves its paired phones (at most once a minute), so a lapsed plan stops them there too |
| `pairing_start(p_host_id, p_host_name)` | `{ id, host_id, expires_at, server_now }`: a pending pairing for the caller, lapsing 5 minutes from the server's clock; ends that host's earlier pending pairing. Refused (`42501`) without pairing in the plan |
| `pairing_confirm(p_id, p_remote_name)` | `{ id, status }`: the caller's own pending pairing becomes active; refused (`P0001`) once the code has expired |
| `pairing_cancel(p_id)` | `{ id, status }`: the caller's own pending pairing ends |
| `pairing_remove(p_id, p_device_name)` | `{ id, status: 'removed' }`: the caller's own pairing (pending or active) ends on any plan; the row keeps `removed_at` and `removed_from` (the device's name). Removing again changes nothing. The relay is then asked to cut the link (`docs/RELAY.md`) |
| `pairing_touch(p_id)` | `{ id, last_used_at }`: the caller's own active pairing's last use, written only when the last one is an hour old or more |
| `pairing_push_register(p_id, p_device_token, p_kinds)` | `{ lookup: { credential, expires_at } \| null }`: the phone says where it takes pushes for its own active pairing (null token: none; a token registered here is dropped from every other account's pairings) and which of `needs`, `replied`, `done` it wants, and gets the 30-day lookup credential its notification extensions join the relay with (`docs/RELAY.md`, Lookups); `lookup` is null without a signing key |
| `push_send(p_host_id, p_kind, p_request_id \| p_chat_id, p_badge?, p_pairing_ids?)` | A host sends `needs`, `answered`, `replied` or `done` after commit. `{ devices }` counts APNs acceptances. The optional badge is a whole number from 0 to 999. The optional array of pairing UUIDs narrows retries to phones that missed a push. `42501` means the plan excludes pairing, `54000` means the account exceeded 60 calls per minute. HTTP 503 with `55000` means APNs is unconfigured or failed. When available, `error.details` contains a JSON-encoded array of failed pairing IDs. See [Pushes to the phone](REMOTE_LINK.md#pushes-to-the-phone). |
| `submit_fingerprint` | Device fingerprint and abuse check after sign-in |

Arguments and answers are in the API contract. Answers keep the exact JSON shapes of the old SQL functions.

## Personal Vault Sessions (Device Limits)

Control plane for personal vault multi-device sync (full design: `docs/MULTI_DEVICE_SYNC.md`, sections
6 and 9; ownership and caps: `docs/PLAN_ENFORCEMENT.md`). It enforces `vault_max_open_devices`, handles
take-over, and carries each device's publish marker. It holds no vault content and no keys. Only
signed-in devices use it; signed-out devices rely on an owner claim stored inside the vault file.

Code: `appwrite/src/api/rpc/sessions.ts` (the old `20260926150829`, `20260926150905`, `20260927234038`
and plan enforcement migrations).

### `personal_vault_sessions`
One row per (user, vault, device). Key `(user_id, vault_key, device_id)`; these three are normal fields
in Realtime payloads.

| Column | Type | Notes |
|--------|------|-------|
| `user_id` | UUID | Cascade delete |
| `vault_key` | UUID | The vault's lineage id (`sync_state.lineage_id` inside the file) |
| `device_id` | UUID | Per-install device id |
| `lease_id` | UUID | New on every acquire; heartbeat and release must match it |
| `session_nonce` | UUID | Per app launch; a second running copy with the same device id is superseded |
| `device_name` | text | 1 to 120 characters |
| `platform` | text | `macos`, `windows`, `linux`, `ios`, `ipados` |
| `app_version`, `file_name`, `file_id`, `location` | text / UUID | Shown to other devices ("open on MacBook from iCloud Drive") |
| `status` | text | `active`, `released`, `expired`, `displaced` |
| `acquired_at`, `heartbeat_at`, `expires_at`, `last_active_at` | datetime | Lease time limit is 90 s, heartbeat every 30 s |
| `busy` | json | `{sessions, jobs}` counts, at most 256 bytes. Busy devices are displaced last |
| `flags` | json | Side-file and similar flags, at most 256 bytes |
| `displaced_by_device`, `displaced_reason`, `displaced_at` | UUID / text / datetime | Reason is `takeover`, `plan_limit`, `device_cap`, `not_owner` or `update_required` |
| `written_vv`, `written_at` | json / datetime | The last publish marker of this device, at most 1024 bytes |
| `pending_changes` | boolean | The device has changes it could not publish |
| `abandoned_at` | datetime | Set by "Stop waiting for X"; cleared when that device reports a new marker |

- Users read only their own rows. Clients never write the table directly; they use the RPCs below.
- Realtime: each row has read permission for its owner. The desktop subscribes to its own rows
  (`device_id` equal to its id) to learn about a displacement in 1 to 2 s; the next heartbeat is the fallback.
- The nightly job deletes rows whose last heartbeat is older than 30 days.

### Session RPCs

| Function | Returns | Purpose |
|----------|---------|---------|
| `vault_session_peek(p_vault_key, p_device_id, p_platform, p_app_version)` | `{limit, holders}` or null | Read-only check before the password prompt (3 s timeout on the client; skipped when offline) |
| `vault_session_acquire(p_vault_key, p_device_id, p_session_nonce, p_device_name, p_platform, p_app_version, p_file_name, p_file_id, p_location, p_takeover, p_claim)` | object | Takes the lease. At the limit without `p_takeover`: `{granted: false, limit, holders, sessions}`. With `p_takeover`: displaces the least busy, least recently active holders (`reason = 'takeover'`). Granted: `{granted: true, lease_id, limit, ttl_seconds: 90, heartbeat_seconds: 30, sessions}`. More than 200 sessions in a day returns `too_many_sessions` |
| `vault_session_heartbeat(p_vault_key, p_device_id, p_lease_id, p_active, p_busy, p_flags, p_file_name, p_file_id, p_location, p_written_vv, p_pending)` | object | Extends the lease and records the publish marker. Answers `ok` (with `limit` and `sessions`), `displaced` (with `reason` and the other device's name), or `lost` (`unknown`, `superseded`, `released`, `expired`). A released or lapsed lease is never revived. Applies plan-limit displacement after a downgrade (keeps busy devices, then the most recently active) |
| `vault_session_release(p_vault_key, p_device_id, p_lease_id, p_written_vv, p_pending)` | null | Releases the lease on lock, window close and quit, with the final publish marker |
| `vault_session_abandon(p_vault_key, p_device_id, p_target_device_id)` | null | "Stop waiting for X": ignore that device's publish marker until it reports a new one |

Acquire, heartbeat, release and abandon answer `28000` when not signed in (peek returns null). Acquire
and heartbeat take the `vault-acct:<uid>` and `vault-owner:<vault_key>` guards, which replace the old
per-(user, vault) advisory lock. The `sessions` list of acquire and heartbeat holds the other devices'
rows with `status`, `last_active_at`, `heartbeat_at`, `busy`, `flags`, `written_vv`, `written_at`,
`pending_changes` and `abandoned`. Every heartbeat writes `flags` and `heartbeat_at`; `last_active_at`
moves only while that device is in use, so clients time the side-file flag by `heartbeat_at`.

The client treats any server problem (network, timeout, 5xx, error code, malformed answer) as
"unconfirmed", never as a denial: only a well-formed `granted: false` with holders denies an open.

## Deploy

### Local development

Only a loopback endpoint for a development project can run the automatic path. It applies missing
schema objects, configures the function from the local environment and activates a new deployment.
Use `npm run appwrite:deploy` with the local env file described in [LOCAL_APPWRITE.md](LOCAL_APPWRITE.md).
Both hosted project IDs are refused even over a tunnel.

| Local option | Effect |
|---|---|
| No flag | Apply the schema and buckets and activate the API |
| `--seed` | Also insert missing tier features and default settings |
| `--function-only` | Apply function settings and supplied variables, then deploy |
| `--skip-function` | Only apply schema and buckets |

### Hosted preparation

Before a change, record the active deployment ID, back up the database and storage together,
and rehearse restoration on isolated data. Keep the existing signing keys, function settings and
variable names. The normal build includes the coordinated vault contract. Even with rotation
disabled it rejects old unversioned encrypted writes. Follow the [API contract](appwrite-migration/API_CONTRACT.md)
for a client cutover. Use a separately tested, backward-compatible build for earlier website changes.

After authorization, supply the hosted project, API endpoint and deployment credential through the
environment. Only the configured Appwrite host is accepted. Pin the expected project, active deployment
and reviewed archive digest independently of the environment.

```bash
node appwrite/scripts/deploy.ts --prepare-release "$REVIEWED_ARCHIVE" \
  --sha256 "$REVIEWED_SHA256" --expected-project "$REVIEWED_PROJECT" \
  --expected-active "$REVIEWED_ACTIVE_DEPLOYMENT"
```

This creates the private account request table if absent, checks its permissions and columns,
and uploads an **inactive** API. It leaves existing variables, settings, plans and unrelated tables
alone. The schedule is one of those settings: when it changed here, set it in the function's settings before
activating. Repair a partially created table before retrying. Verify the completed build, target and
previous active ID again before a separately authorized activation. Roll back to the recorded
compatible deployment if acceptance fails, preserving queued requests. After rotation, maintain the
new version checks and fix forward.

The website version that ends a team one member at a time goes live before this API, because the API refuses
a request that takes more seats than one transaction holds.

Once after activating an API that compares whole vault teams, run `reconcile_vault_membership` for every
vault: an existing vault is otherwise only repaired at its next member change. The script reports what is
wrong and changes nothing until `--apply` names the project:

```bash
node appwrite/scripts/reconcile-vault-teams.ts
node appwrite/scripts/reconcile-vault-teams.ts --apply "$REVIEWED_PROJECT"
```

The nightly job finishes the clean-up of deleted accounts, but of none when there are more than 5. The script does
it for any number. It reads and writes the tables itself, so it needs no new API: look at its report before
activating, because the first night after it cleans up a backlog of 5 or less. It also finds accounts the nightly job
does not, because it looks at every table with rows an account leaves. The report gives an ID and what our records
hold of it, with the ended teams that go too, then the rows by table, and changes nothing until `--apply` names the
project. A report after it must say 0. Rows that only say who did something stay and are not counted. Take a
backup first, because the rows and files cannot be brought back otherwise:

```bash
node appwrite/scripts/finish-deleted-accounts.ts
node appwrite/scripts/finish-deleted-accounts.ts --apply "$REVIEWED_PROJECT"
```

The same report lists the new accounts that the nightly job would block, by ID with the teams and vaults of the older
records, and says so when they are too many for one night. Look at each one before activating (see
[Blocked accounts](#blocked-accounts)). The script blocks nobody, with `--apply` neither: only the nightly job does.

On lines of their own it lists the new accounts that have a profile of their own and older records too. The nightly job
leaves them alone, so check each one once: do these teams and vaults really belong to this person? An account that
support gave an older team shows up here too, and is fine. If the records are somebody else's, block the account in
Appwrite, end its sessions and go on as under [Blocked accounts](#blocked-accounts).

A plan belongs to one team. The API checks this when a team gets a plan, so a deploy changes no index and
does not stop on teams that already share one. Those teams can still be edited, and either can lose the plan.
Look for them before activating, and once more after it, because the previous API did not check:

```bash
node appwrite/scripts/check-team-plans.ts
```

It only reads, prints plan and team IDs, and exits 1 if it finds any. Decide by hand which team keeps the
plan, then end it on the other one. Look at who is on that other team first: taking the plan off also settles
its vaults, which can end people's access.

### Push and monitoring

Run `node appwrite/scripts/deploy.ts --check-push "$EXPECTED_APPLE_TEAM"` in a separate
environment with the intended release variables. This offline check requires an explicit production
environment, matching team, release bundle ID, key ID and parseable APNs key. It cannot establish
Apple key validity or delivery. Confirm the deployed variables and send a real TestFlight notification
to an authorized test device before release. Verify the lock screen, lookup, reply and revocation.

A scheduler can run `node appwrite/scripts/check-relay.ts "$RELAY_HEALTH_URL"` every 30 seconds
or longer. It exits nonzero on a timeout, redirect, throttle, unavailable response, or unexpected
body or cache policy. Route repeated failures to an operator. Function error logs emit the aggregate
events `push-not-configured`, `push-delivery-failed`, `deletion-queue-check-failed` and
`deletion-queue`. The nightly queue reminder includes a count of cases aged at least 23 days,
leaving a week in the 30-day review window. Alert separately when the daily schedule stops.
No external alert destination is set up by these scripts.

Tests:

```bash
npm run test:server                      # unit tests (cd appwrite && npm test)
cd appwrite && npx vitest run tests/live # live tests against the local stack
```

## Secrets

Hosted variables are configured separately. Local deploys read the following names from the environment.

| Variable | Meaning |
|---|---|
| `CONDUIT_SERVICE_SECRET` | Shared secret for service calls (`x-conduit-service` header). The website and scripts need the same value |
| `CONDUIT_API_ENDPOINT` | The API address the function uses. Needed when the public endpoint is not reachable from the function container (local: `http://appwrite-api/v1`) |
| `CONDUIT_ABUSE_CHECKS` | `off` turns off abuse scoring in `submit_fingerprint` (local stacks). Leave unset in production |
| `RESEND_API_KEY` | Sends feedback emails. Without it, feedback is saved but no email goes out |
| `RESEND_CONTACTS_API_KEY`, `RESEND_SEGMENT_ID` | Adds new users to the "Conduit Desktop Users" segment. Without them, nothing is added |
| `FEEDBACK_FROM`, `FEEDBACK_TO` | Feedback email sender and recipient (defaults: `bugs@` and `support@conduitdesktop.com`) |
| `CONDUIT_RELAY_SIGNING_KEY` | Signs the relay tokens hosts and phones join the relay with: an Ed25519 private key, PKCS#8 DER as base64. The relay gets its public half as `RELAY_TOKEN_PUBLIC_KEY`. Without it `relay_token` answers `55000` and no device reaches the relay |
| `CONDUIT_LOOKUP_SIGNING_KEY` | Signs the lookup credentials of paired phones' notification extensions: an Ed25519 private key, PKCS#8 DER as base64. The relay gets its public half as `RELAY_LOOKUP_PUBLIC_KEY`. Without it no credential is issued and press and hold fetches nothing |
The website version that ends a team one member at a time goes live before this API, because the API refuses
a request that takes more seats than one transaction holds.

Once after activating an API that compares whole vault teams, run `reconcile_vault_membership` for every
vault: an existing vault is otherwise only repaired at its next member change. The script reports what is
wrong and changes nothing until `--apply` names the project:

```bash
node appwrite/scripts/reconcile-vault-teams.ts
node appwrite/scripts/reconcile-vault-teams.ts --apply "$REVIEWED_PROJECT"
```

The nightly job finishes the clean-up of deleted accounts, but of none when there are more than 5. The script does
it for any number. It reads and writes the tables itself, so it needs no new API: look at its report before
activating, because the first night after it cleans up a backlog of 5 or less. It also finds accounts the nightly job
does not, because it looks at every table with rows an account leaves. The report gives an ID and what our records
hold of it, with the ended teams that go too, then the rows by table, and changes nothing until `--apply` names the
project. A report after it must say 0. Rows that only say who did something stay and are not counted. Take a
backup first, because the rows and files cannot be brought back otherwise:

```bash
node appwrite/scripts/finish-deleted-accounts.ts
node appwrite/scripts/finish-deleted-accounts.ts --apply "$REVIEWED_PROJECT"
```

The same report lists the new accounts that the nightly job would block, by ID with the teams and vaults of the older
records, and says so when they are too many for one night. Look at each one before activating (see
[Blocked accounts](#blocked-accounts)). The script blocks nobody, with `--apply` neither: only the nightly job does.

On lines of their own it lists the new accounts that have a profile of their own and older records too. The nightly job
leaves them alone, so check each one once: do these teams and vaults really belong to this person? An account that
support gave an older team shows up here too, and is fine. If the records are somebody else's, block the account in
Appwrite, end its sessions and go on as under [Blocked accounts](#blocked-accounts).

A plan belongs to one team. The API checks this when a team gets a plan, so a deploy changes no index and
does not stop on teams that already share one. Those teams can still be edited, and either can lose the plan.
Look for them before activating, and once more after it, because the previous API did not check:

```bash
node appwrite/scripts/check-team-plans.ts
```

It only reads, prints plan and team IDs, and exits 1 if it finds any. Decide by hand which team keeps the
plan, then end it on the other one. Look at who is on that other team first: taking the plan off also settles
its vaults, which can end people's access.

| `CONDUIT_APNS_KEY` | The team's APNs auth key (the `.p8` file, its text or that text as base64). Without it, or any of the four below, no push is sent |
| `CONDUIT_APNS_KEY_ID`, `CONDUIT_APNS_TEAM_ID` | The key's id and the Apple team (not secret) |
| `CONDUIT_APNS_TOPIC` | The iOS app's bundle id the pushes are for (not secret) |
| `CONDUIT_APNS_ENVIRONMENT` | `production` (default) or `sandbox` for development builds (not secret) |

Deploys and scripts also need `APPWRITE_API_KEY`. Never ship the API key or the service secret in an app.

## Important Implementation Details

- **Raw Realtime rows:** Realtime payloads are not decoded by the function. Single-key tables send the key as `$id`, and JSON columns arrive as strings. Decode before use.
- **Profile right after sign-up:** the `user_profiles` row comes from the `users.*.create` event within a second or two. Code that reads it right after creating an account should retry briefly.
- **Offline support:** if the network is down but the saved session has not expired (or the cached tier is still valid), the app uses cached auth state.
- **Embeds are limited:** `select` supports only these to-one embeds: `user_profiles.tier`, `team_members.team`, `team_invitations.team`, `team_vault_members.team_vault`. For anything else, run two queries and merge client-side.
- **No email on `user_profiles`:** email lives on the Appwrite user. Use `get_team_members_with_email`.
- **Write races:** a write that loses a guard race eight times in a row answers `40001`. Retry later.
- **File size:** 7 MB per file through the function.
