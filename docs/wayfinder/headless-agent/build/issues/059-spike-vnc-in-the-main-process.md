# 059: Spike: VNC in the main process

**What to build:** Check the new VNC library from the main process against real servers before switching to it.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (real VNC servers: macOS Screen Sharing, a Windows VNC server, a Linux VNC server)

- [ ] Answer: Does login work against macOS Screen Sharing (Apple security types) and Windows and Linux VNC servers?
- [ ] Answer: Do frames arrive and does input work?
- [ ] Answer: Is the library, rewritten in October 2026, stable enough to adopt?
- [ ] Findings written up and linked from the tickets they gate: 069 (VNC connects and logs in from the main process).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
