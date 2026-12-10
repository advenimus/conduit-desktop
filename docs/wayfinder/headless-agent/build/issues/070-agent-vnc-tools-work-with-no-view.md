# 070: Agent VNC tools work with no view

**What to build:** VNC tools (screenshot, type, click, keys, mouse) work on the main-process session with no view mounted, instead of timing out after 10 seconds.

**Blocked by:** 069 (VNC connects and logs in from the main process)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** spike 059, [findings/059-vnc-in-the-main-process.md](../findings/059-vnc-in-the-main-process.md) (screenshot from the main-process framebuffer with `sharp`, 8 to 24 ms at 1080p, now lossless and with the remote pointer drawn in; clicks and wheel are `pointerEvent` masks in framebuffer pixels; delete the renderer relay and its 10 second timeout).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: each VNC tool acts on the main-process session.
- [x] Live suite `mcp`: VNC screenshot and typing work with no view. (The scenarios live in the opt-in suite `vnc`, against a real VNC server.)
- [x] Merged to the private integration branch, tests green, type check and build pass.
