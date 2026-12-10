# 015: Migrate: locking works per vault

**What to build:** Manual lock, idle lock, soft lock and the lock reason act on one vault. A lock closes only that vault's sessions, found through the session record.

**Blocked by:** 002 (Prefactor: every session records where it came from), 013 (Expand: a set of open vaults beside the single vault)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

**Findings:** spike 012, [findings/012-heartbeat-and-release-with-several-vaults.md](../findings/012-heartbeat-and-release-with-several-vaults.md) (a device-cap displacement locks every personal vault of the device at once: one notice).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: a manual lock of one vault closes only sessions recorded against it; a soft lock of one vault keeps its sessions running; idle lock and lock reason are per vault.
- [x] Live suite `lifecycle`: passes.
- [x] If this batch cannot stay green alone because the opening batches rely on it, it shares the private integration branch with them and green is promised at the contract ticket; say so in the merge note.
- [x] Merged to the private integration branch, tests green, type check and build pass.
