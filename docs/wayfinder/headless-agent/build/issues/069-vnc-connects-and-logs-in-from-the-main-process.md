# 069: VNC connects and logs in from the main process

**What to build:** VNC sessions connect and log in from the main process with the new VNC library, using the security types the spike proved, so a VNC session can run with no view.

**Blocked by:** 059 (Spike: VNC in the main process)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: login with each proven security type against a fake server; frames are produced in the main process with no view mounted.
- [ ] The VNC password for these sessions is read in the main process.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
