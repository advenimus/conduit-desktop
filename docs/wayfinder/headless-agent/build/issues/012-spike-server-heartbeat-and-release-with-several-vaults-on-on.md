# 012: Spike: server heartbeat and release with several vaults on one device

**What to build:** Check that the server's lease heartbeat and release paths work when one device holds several vaults at once, including several personal vaults.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK (runs against the local Appwrite stack)

- [ ] Answer: Do the heartbeat and release paths handle one device holding leases on several vaults, personal and team, including several personal vaults?
- [ ] Answer: Does releasing one vault leave the device's other leases intact?
- [ ] Answer: Does the five-device cap still count devices, not vaults?
- [ ] Answer: Is any server change needed?
- [ ] Findings written up and linked from the tickets they gate: 016 (Migrate: open several vaults at once (sync slot and leases)).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
