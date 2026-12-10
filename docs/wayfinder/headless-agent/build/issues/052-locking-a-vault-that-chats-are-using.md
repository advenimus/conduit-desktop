# 052: Locking a vault that chats are using

**What to build:** Locking a vault that chats are using warns first. If the user goes ahead, that vault's sessions close and its chats pause with a note, then carry on when the vault opens again. On Free, if another device takes the vault, chats pause and sessions stay up.

**Blocked by:** 015 (Migrate: locking works per vault), 016 (Migrate: open several vaults at once (sync slot and leases)), 043 (Restart recovery)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the warning shows only when a chat uses the vault; going ahead closes only that vault's sessions and pauses only its chats; reopening lets them carry on; on Free, another device taking the vault pauses chats and keeps sessions.
- [x] Live suite `chats`: lock a vault in use, then reopen it.
- [x] Merged to the private integration branch, tests green, type check and build pass.
