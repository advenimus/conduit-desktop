# 071: VNC view as a frame viewer

**What to build:** The VNC tab draws frames from the main process, as RDP does. The renderer no longer holds the VNC password.

**Blocked by:** 069 (VNC connects and logs in from the main process)

**Status:** built on build/071-vnc-frame-viewer, being brought onto integration

**Left:** rebase onto the integration branch and merge.

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** spike 059, [findings/059-vnc-in-the-main-process.md](../findings/059-vnc-in-the-main-process.md) (run the owner's macOS and Windows check list before this merges, since removing noVNC cannot fall back; keep scaling to the pane, as x11vnc refuses remote resize; remove `@novnc/novnc`, its patch file and the WebSocket bridge).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the VNC tab shows frames from the main process; input from the tab reaches the session; the renderer never receives the password.
- [ ] The features doc and the contributor guide say VNC uses the new library, which is now true.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
