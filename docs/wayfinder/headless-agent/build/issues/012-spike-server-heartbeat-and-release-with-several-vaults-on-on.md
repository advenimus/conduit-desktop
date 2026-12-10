# 012: Spike: server heartbeat and release with several vaults on one device

**What to build:** Check that the server's lease heartbeat and release paths work when one device holds several vaults at once, including several personal vaults.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK (runs against the local Appwrite stack)

**Findings:** [findings/012-heartbeat-and-release-with-several-vaults.md](../findings/012-heartbeat-and-release-with-several-vaults.md). Short answer: yes, today's server already allows it; no server or schema change is needed.

- [x] Answer: Do the heartbeat and release paths handle one device holding leases on several vaults, personal and team, including several personal vaults?
- [x] Answer: Does releasing one vault leave the device's other leases intact?
- [x] Answer: Does the five-device cap still count devices, not vaults?
- [x] Answer: Is any server change needed?
- [x] Findings written up and linked from the tickets they gate: 016 (Migrate: open several vaults at once (sync slot and leases)).
- [x] Merged to the private integration branch, tests green, type check and build pass.
