# 066: Trusted vaults stay open on window close and screen lock

**What to build:** Design decision needed from the owner first: Whether the window shows that trusted vaults stay open after window close and screen lock (today only the tray says how many vaults are open). (Decision D11 in the build README.) Closing the window or locking the screen keeps trusted vaults open, and agents keep working. The window opens again with no unlock. Vaults that are not trusted keep today's rules: they lock on close to tray, and on idle or screen lock if set.

**Blocked by:** 015 (Migrate: locking works per vault), 056 (Prefactor: one main window reference), 061 (Check: macOS Keychain gap and team vaults on window close), 063 (Grant and remove trust)

**Status:** needs-owner-decision

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (on the integration branch window close, idle and screen lock already lock every vault, team vaults included, verified live; only the shipped 0.18.x app leaves team vaults open. Change all three paths to skip trusted vaults of either kind and keep locking untrusted ones. Holding trusted vaults in memory adds no exposure through the Keychain gap, assumed).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: window close and screen lock leave trusted vaults open and lock untrusted ones as today.
- [ ] Live suite `trust`: close to tray keeps a trusted vault open.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (the lock rules for trusted vaults) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
