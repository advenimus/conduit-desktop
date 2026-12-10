# 058: Spike: Linux without a window

**What to build:** Find out how Conduit behaves on Linux with no window open.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: Linux machine checklist

**Phase:** Phase 4: Trusted vaults and running from the tray

**Findings:** [findings/057-058-windows-linux-from-docs.md](../findings/057-058-windows-linux-from-docs.md) (answered from primary sources on 2026-12-07, no Windows or Linux machine yet; each answer is tagged verified from source or unproven, with an owner checklist per VM).

**Type:** HITL (Linux machine, X11 and Wayland)

- [ ] Answer: Does capture of a never-shown window work on X11 and on Wayland?
- [ ] Answer: Which desktops show a tray, and what happens on those that do not?
- [ ] Answer: Which secret store is used, and what happens with the unprotected fallback?
- [x] Findings written up and linked from the tickets they gate: 075 (Windows and Linux running without a window).
- [x] Merged to the private integration branch, tests green, type check and build pass.
