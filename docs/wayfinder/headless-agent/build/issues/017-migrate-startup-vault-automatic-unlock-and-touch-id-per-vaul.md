# 017: Migrate: startup vault, automatic unlock and Touch ID per vault

**What to build:** The startup vault setting, automatic unlock and Touch ID unlock work per vault, so several vaults can open at start and each unlocks on its own.

**Blocked by:** 016 (Migrate: open several vaults at once (sync slot and leases))

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: each vault set to open at start opens; automatic unlock runs per vault; Touch ID unlock opens the vault it was set up for and no other.
- [ ] Live suite `startup`: passes with two vaults set to open at start.
- [ ] A vault with no automatic unlock still asks for its own password.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
