# 018: Migrate: backups per vault

**What to build:** Backups run per open vault, and locking one vault tears down only that vault's backups.

**Blocked by:** 016 (Migrate: open several vaults at once (sync slot and leases))

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: each open vault backs up on its own; locking one vault stops only its backups.
- [x] Live suite `backup`: passes with two vaults open.
- [x] Restoring a backup restores into the vault it came from.
- [x] Merged to the private integration branch, tests green, type check and build pass.
