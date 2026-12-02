# 071: VNC view as a frame viewer

**What to build:** The VNC tab draws frames from the main process, as RDP does. The renderer no longer holds the VNC password.

**Blocked by:** 069 (VNC connects and logs in from the main process)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the VNC tab shows frames from the main process; input from the tab reaches the session; the renderer never receives the password.
- [ ] The features doc and the contributor guide say VNC uses the new library, which is now true.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
