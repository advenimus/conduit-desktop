# 070: Agent VNC tools work with no view

**What to build:** VNC tools (screenshot, type, click, keys, mouse) work on the main-process session with no view mounted, instead of timing out after 10 seconds.

**Blocked by:** 069 (VNC connects and logs in from the main process)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: each VNC tool acts on the main-process session.
- [ ] Live suite `mcp`: VNC screenshot and typing work with no view.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
