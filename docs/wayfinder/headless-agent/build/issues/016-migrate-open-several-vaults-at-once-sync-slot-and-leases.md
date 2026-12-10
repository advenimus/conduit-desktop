# 016: Migrate: open several vaults at once (sync slot and leases)

**What to build:** Several vaults can be open together: several personal vaults and several team vaults, with no limit on how many. The sync slot holds several personal vaults instead of exactly one, opening one vault never closes another, and cloud sync runs per vault. The Free plan rule (a vault open on one device at a time) holds per vault.

**Blocked by:** 012 (Spike: server heartbeat and release with several vaults on one device), 013 (Expand: a set of open vaults beside the single vault), 015 (Migrate: locking works per vault)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

**Findings:** spike 012, [findings/012-heartbeat-and-release-with-several-vaults.md](../findings/012-heartbeat-and-release-with-several-vaults.md) (no server change; one lease call in flight per device, per-vault busy, one Realtime subscription, per-vault team locks).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: opening a vault never closes another; the sync slot holds several personal vaults and several team vaults at once; cloud sync runs per vault; on Free, another device taking vault A leaves vault B open.
- [x] Live suite `sync`: passes, including a device holding two personal vaults.
- [x] Live suite `ownership`: passes.
- [x] Lease heartbeat and release follow the spike findings.
- [x] Personal and team vaults are no longer mutually exclusive.
- [x] Merged to the private integration branch, tests green, type check and build pass.
