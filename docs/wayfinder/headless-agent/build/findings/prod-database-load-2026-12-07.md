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
