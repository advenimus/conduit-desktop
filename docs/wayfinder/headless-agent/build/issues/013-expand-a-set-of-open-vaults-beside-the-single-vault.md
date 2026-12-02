# 013: Expand: a set of open vaults beside the single vault

**What to build:** A registry of open vaults keyed by vault id, with a lock reason per vault, sits beside today's single vault. It can hold several personal vaults and several team vaults. The old single-vault accessors delegate to it, so nothing changes for callers yet.

**Blocked by:** 011 (Characterisation tests for today's single-vault behaviour)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

**Findings:** spike 012, [findings/012-heartbeat-and-release-with-several-vaults.md](../findings/012-heartbeat-and-release-with-several-vaults.md) (key the registry by vault key; never hold one vault key twice).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the registry holds several personal and several team vaults at once; each has its own lock reason; the old accessors return exactly what they did before.
- [ ] Characterisation: every test from the characterisation ticket stays green.
- [ ] No caller changes in this ticket.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
