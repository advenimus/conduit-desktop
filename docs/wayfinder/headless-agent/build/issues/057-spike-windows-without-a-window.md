# 057: Spike: Windows without a window

**What to build:** Find out how Conduit behaves on Windows with no window open.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: Windows machine checklist

**Phase:** Phase 4: Trusted vaults and running from the tray

**Findings:** [findings/057-058-windows-linux-from-docs.md](../findings/057-058-windows-linux-from-docs.md) (answered from primary sources on 2026-12-07, no Windows or Linux machine yet; each answer is tagged verified from source or unproven, with an owner checklist per VM).

**Type:** HITL (Windows machine)

- [ ] Answer: How do occlusion and screen lock affect hidden web sessions?
- [ ] Answer: Does the WebView2 helper work under a hidden owner window?
- [ ] Answer: Do the tray and start at login work?
- [ ] Answer: How strong is key storage, given any same-user process can read it?
- [x] Findings written up and linked from the tickets they gate: 075 (Windows and Linux running without a window).
- [x] Merged to the private integration branch, tests green, type check and build pass.
