# 058: Spike: Linux without a window

**What to build:** Find out how Conduit behaves on Linux with no window open.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (Linux machine, X11 and Wayland)

- [ ] Answer: Does capture of a never-shown window work on X11 and on Wayland?
- [ ] Answer: Which desktops show a tray, and what happens on those that do not?
- [ ] Answer: Which secret store is used, and what happens with the unprotected fallback?
- [ ] Findings written up and linked from the tickets they gate: 075 (Windows and Linux running without a window).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
