# 074: Windows Hello start unlock

**What to build:** Design decision needed from the owner first: Windows and Linux specifics for the tray, start at login and key storage. (Decision D13 in the build README.) On Windows, one Windows Hello prompt opens every trusted vault that has it set up at start, matching Touch ID on macOS.

**Blocked by:** 060 (Spike: Windows Hello and TPM prompts), 064 (Start unlock (macOS))

**Status:** needs-owner-decision

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (Windows machine with Windows Hello)

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: start unlock logic with Windows Hello faked: one prompt opens all vaults set up for it, the rest ask for their password.
- [ ] Windows test path: start unlock on a real Windows machine.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (trusted vault unlock on Windows (OS-only code may be noted harmless with the real-machine check as cover)) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
