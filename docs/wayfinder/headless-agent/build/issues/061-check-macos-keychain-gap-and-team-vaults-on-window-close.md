# 061: Check: macOS Keychain gap and team vaults on window close

**What to build:** Two checks on a signed macOS build before trusted vaults change the lock rules.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: signed-build Keychain check

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (packaged, signed macOS build)

**Findings:** [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md). Short answer: (1) yes, on an ad-hoc signed copy of the packaged build, Conduit's binary run as Node reads Conduit's Keychain item with no prompt through the `koffi` module the app ships, and decrypts everything sealed with the OS store; a Developer ID build is expected to match, and the owner's five-minute check at the end of the findings confirms it. (2) On the integration branch, no: closing the window locks every vault, team vaults included (verified live); on the shipped 0.18.x app, yes.

- [ ] Answer: Does the run-as-Node gap let another process open Conduit's Keychain item? (Answered on an ad-hoc build; the signed-build step is the owner's check list in the findings.)
- [x] Answer: Do team vaults already stay open in the main process after the window closes?
- [x] Findings written up and linked from the tickets they gate: 066 (Trusted vaults stay open on window close and screen lock), and 063, 064, 065 and 072.
- [x] Merged to the private integration branch, tests green, type check and build pass.
