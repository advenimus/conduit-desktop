# 019: Migrate: MCP entry and credential tools name their vault

**What to build:** Design decision needed from the owner first: Whether a tool call names its vault with a vault parameter or with a vault-qualified entry id. (Decision D2 in the build README.) Entry and credential tools name the vault they act on. Search covers every open vault, and each hit says which vault it came from. Agent writes name the vault they changed.

**Blocked by:** 006 (Secret typing rule (the leak fix)), 013 (Expand: a set of open vaults beside the single vault)

**Status:** needs-owner-decision

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] MCP: entry and credential tools carry the vault in the decided shape, in and out.
- [ ] Unit: search covers every open vault; each hit names its vault; locked vaults are skipped and the result says so; a write names the vault it changed.
- [ ] Live suite `mcp`: passes.
- [ ] Tool descriptions and agent instructions change in this same ticket, so external agents never call these tools the old way in between.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (if this ticket touches the secret typing rule or the approval rules, those parts) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
