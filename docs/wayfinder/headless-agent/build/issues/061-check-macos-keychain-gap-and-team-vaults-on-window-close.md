# 061: Check: macOS Keychain gap and team vaults on window close

**What to build:** Two checks on a signed macOS build before trusted vaults change the lock rules.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (packaged, signed macOS build)

- [ ] Answer: Does the run-as-Node gap let another process open Conduit's Keychain item?
- [ ] Answer: Do team vaults already stay open in the main process after the window closes?
- [ ] Findings written up and linked from the tickets they gate: 066 (Trusted vaults stay open on window close and screen lock).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
