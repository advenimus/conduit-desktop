# 063: Grant and remove trust

**What to build:** The user can make a vault a trusted vault by typing its master password again after a plain warning of what agents can then do. The trust badge shows everywhere. Trust turns off with one click and no password. "Trust this vault" is offered in the vault list and in a chat paused because its vault is locked.

**Blocked by:** 026 (Vault panel), 052 (Locking a vault that chats are using), 062 (Live suite skeleton: trust)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (any program running as the user can open what Conduit seals with the OS store, so never seal anything for trust; keep trust in memory plus a non-secret settings flag; the warning must not claim the keychain keeps other programs away).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: trust needs the correct master password; a wrong one grants nothing; one click removes trust; nothing new is written to disk for trust.
- [ ] Live suite `trust`: grant, see the badge, remove.
- [ ] A team vault can be trusted only if a team admin allows it (wired in the team admin ticket).
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (trusted vault unlock) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
