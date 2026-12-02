# 014: Expand: the renderer vault store holds several open vaults

**What to build:** The renderer's vault store can hold several open vaults, including several personal vaults. The old single-vault selectors keep working on top of it.

**Blocked by:** 013 (Expand: a set of open vaults beside the single vault)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the store holds several open vaults; the old selectors return what they did before.
- [ ] No screen changes in this ticket.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
