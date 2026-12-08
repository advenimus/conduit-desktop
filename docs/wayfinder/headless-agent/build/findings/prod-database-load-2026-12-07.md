# Production database load, 2026-12-07 (read-only checks)

Owner allowed read-only checks on the production server. Nothing was changed.

## What uses the CPU
- `appwrite-mongodb` used 5 to 6 of 8 cores (load average about 10 to 12).
- The running operations were almost all one query shape on the Conduit Desktop project's `transactionLogs` collection (`_01a13afe-c500-70e7-b146-04a4473b9704_transactionLogs`): `find({transactionInternalId: X}).sort({_id: 1})` with no real limit and `maxTimeMS: 15000`, each running 10 to 13 seconds.
- The plan was `IXSCAN { _id: 1 }`: MongoDB walks the `_id` index (to avoid sorting) across the whole collection instead of using the existing `{transactionInternalId: 1}` index.

## Why it keeps getting worse
- `transactionLogs` holds 1,096,217 rows (752 MB), from 2026-10-15 on, growing about 26,000 a day. `transactions` holds 495,918 rows. Nothing removes committed ones.
- Each Appwrite transaction commit (our `api` function opens one per batch of writes in `appwrite/src/api/store.ts`) runs this lookup, so every write costs a full walk of the collection. The queries are close to their 15 s limit; past it, commits will fail.

## Fix options (owner decides; production change)
1. Add a compound index `{transactionInternalId: 1, _id: 1}` to that collection (and to Conduit Staging's): the lookup then reads only that transaction's rows and needs no sort walk. Small, quick, reversible (drop the index).
2. Remove committed transactions and their logs older than a safe window (they are history only once committed). Larger, deletes data.
3. Report it to Appwrite: transaction logs are never cleaned up and the commit lookup picks the `_id` index.

## Owner decision
- 2026-12-07: the owner said yes to option 1 (add the compound index `{transactionInternalId: 1, _id: 1}`), to be done after they reboot their Mac, through their own shell on the server. Check the lookup time before and after.

## Applied 2026-12-07 (owner approved)

- Root cause, proven by `explain`: the collection already had `{transactionInternalId: 1}`, but the planner chose `{_id: 1}` to avoid an in-memory sort, so each lookup walked every row.
- Added `{transactionInternalId: 1, _id: 1}` named `_cw_transaction_id_order` to `_01a13afe-c500-70e7-b146-04a4473b9704_transactionLogs` only (Conduit Desktop). Build took 7.6 s.
- Before: 9,078 ms, 1,101,136 keys and documents examined for 3 rows. After: 3 ms, 3 keys and 3 documents, plan uses the new index.
- Staging (`_01a14099-..._transactionLogs`, 2,272 rows) left alone: its lookup takes 7 to 33 ms.
- Server load average fell from about 12 to 4.7 within two minutes. No user query ran longer than 1 s in three checks 20 s apart.
- Nothing else changed. Temp scripts removed from the host and the container.
- Still open: nothing purges `transactionLogs` (about 26k rows a day); an Appwrite upgrade could drop or rebuild indexes, so check that this index still exists after each upgrade.

## Why nothing was ever cleaned up (fixed 2026-12-07, owner approved)

- Every job on the Appwrite deletes queue failed before it ran: the worker's `certificates` resource throws when `_APP_EMAIL_CERTIFICATES` is empty, and `.env` set it to empty, so the fallback `_APP_SYSTEM_SECURITY_EMAIL_ADDRESS` was never used (the worker container does not receive that variable anyway). About 1,970 failures in 20 hours.
- Effect: the daily maintenance never deleted expired transactions (498,234 of 498,245 were expired), their logs, expired sessions, tokens, challenges, old execution logs or deployments, and background cascades after deletions (for example a deleted account's leftovers) failed too.
- Fix: `_APP_EMAIL_CERTIFICATES` set in `/root/docker/appwrite/.env` (backup `.env.bak-20261207-certemail`), then only `appwrite-worker` recreated with `docker compose up -d --no-deps appwrite-worker` on the same image (2.6.2). Delete jobs then ran with no errors.
- Appwrite clears a transaction's logs only in the daily maintenance (midnight server time), not at commit, so the backlog goes in the first run after the fix. Expect a load spike that night.
- Still to check: what earlier failed cascades left behind (deleted accounts, deleted tables).

## Health alerts (added 2026-12-07)

- `/usr/local/sbin/cw-server-alerts.sh`, run every 5 minutes by `/etc/cron.d/cw-server-alerts`, state in `/var/lib/cw-alerts/`. Emails the support address through the server's existing SMTP settings, once when a check starts failing and once when it recovers. `--test` sends one email with every check's status.
- Checks: 5-minute load above 8 (twice in a row), disk above 85 percent, the public API health URL not 200, database operations over 5 s (twice in a row), more than 20 worker errors in 10 minutes, any Appwrite container not running, no good nightly backup in 26 hours.
- First scheduled run at 19:00: every check healthy.

## Backups (checked 2026-12-07)

- Nightly at 03:30 (`/etc/cron.d/appwrite-backup`, `/root/docker/appwrite/backup.sh`): MongoDB dump, uploads, functions, builds and install config, kept 14 days in `/root/backups/nightly`. Every run in the last week succeeded (454 MB on 2026-12-07).
- They sit on the same disk. Off-site copy depends on the Acronis agent (running); whether its jobs succeed was not visible from the shell.
- The certificates and config volume archives are empty (95 bytes); TLS certificates come from Traefik and are reissued automatically.

## After the first nightly cleanup (checked 2026-12-08 08:55 server time)

- Conduit Desktop `transactions`: 498,974 before, 12,335 after (recent ones still inside Appwrite's keep window). `transactionLogs`: 1,103,961 before, 0 after.
- The deletes worker now logs "Transaction logs for transaction ... deleted" for each one, with no errors in the last 4 hours.
- Load average 4.0 / 3.5 / 3.3 (was about 12 before the index, 4.7 right after it).
- The alert script ran all night and sent nothing (log empty), so no check crossed its line during the cleanup.
- Leftovers from the months of failed delete jobs, checked read-only: none. Sessions, tokens, targets, authenticators and challenges all belong to existing users (0 orphans); no expired sessions; the 27 tables match the 27 table records; no table or database group without a record; 3 buckets, 3 file tables.
