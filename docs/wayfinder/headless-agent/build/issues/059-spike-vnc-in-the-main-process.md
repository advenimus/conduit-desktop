# 059: Spike: VNC in the main process

**What to build:** Check the new VNC library from the main process against real servers before switching to it.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: VNC login on macOS Screen Sharing and Windows

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (real VNC servers: macOS Screen Sharing, a Windows VNC server, a Linux VNC server)

**Findings:** [findings/059-vnc-in-the-main-process.md](../findings/059-vnc-in-the-main-process.md). Short answer: adopt `rfb2` 1.1.0 pinned exactly. Linux login, frames and input proven from an Electron main process with no window; macOS proven up to the login (the login itself and Windows wait for the owner's check list at the end of the findings, before 071 merges). Anonymous TLS types fail in Electron, so 069 passes its own security list.

- [ ] Answer: Does login work against macOS Screen Sharing (Apple security types) and Windows and Linux VNC servers? (Linux yes; macOS up to the login; owner's check for the rest.)
- [x] Answer: Do frames arrive and does input work? (Linux yes; owner's check covers macOS and Windows.)
- [x] Answer: Is the library, rewritten in October 2026, stable enough to adopt?
- [x] Findings written up and linked from the tickets they gate: 069 (VNC connects and logs in from the main process).
- [x] Merged to the private integration branch, tests green, type check and build pass.
