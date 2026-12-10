# 028: Check: the iOS app against an account whose desktop has several vaults open

**What to build:** Check that the shipped iOS app behaves when the same account's desktop holds several vaults open, including several personal vaults.

**Blocked by:** 016 (Migrate: open several vaults at once (sync slot and leases))

**Status:** built; gap being closed (2026-12-09)

**Left:** a team edit made on the phone reaches the desktop live, not only at the next reconcile.

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** HITL (iOS device or simulator signed in to a test account)

- [x] Answer: Do sync, leases and device slots on the phone behave when the desktop holds several personal and team vaults?
- [x] Answer: On Free, does the phone taking one vault leave the desktop's other vaults open?
- [x] Answer: Does anything in the iOS app need a fix before the desktop release?
- [x] Findings written up and linked from the tickets they gate: 082 (Desktop final integration check).
- [x] Merged to the private integration branch, tests green, type check and build pass.
