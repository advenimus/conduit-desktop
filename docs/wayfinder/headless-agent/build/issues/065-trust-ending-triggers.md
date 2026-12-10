# 065: Trust-ending triggers

**What to build:** Trust turns off by itself, and must be granted again, on sign-out (every vault on that computer), a master password change (every computer), lost rights (team admin turns agent trust off, leaving the team, or the vault belongs to another account), or 30 days with no agent use. Sleep gaps count correctly.

**Blocked by:** 063 (Grant and remove trust)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (trust leaves nothing on disk to wipe: ending it locks the vault and clears the in-memory and settings flags; no Keychain work).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (fake clock): each trigger ends trust exactly as stated; 30 days unused ends it, 29 does not; a sleep gap is counted correctly.
- [x] Live suite `trust`: each trigger ends trust.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (every trust-ending trigger) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
