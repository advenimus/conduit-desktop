# 064: Start unlock (macOS)

**What to build:** At each app start, one prompt lists the trusted vaults. One Touch ID opens every one that has it set up; the rest ask for their password. Skipping leaves chats waiting. After that, agents use them with no prompts until the app quits.

**Blocked by:** 063 (Grant and remove trust)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (Touch ID reuses Quick Unlock's `.bio.enc` entries and is app logic only, a convenience rather than protection against programs running as the user; open each vault from its own entry and add no new sealed file).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: one prompt lists every trusted vault; one Touch ID opens all that have it; the rest ask for their password; skipping leaves chats waiting.
- [ ] Live suite `trust`: start unlock after a restart.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (trusted vault unlock) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
