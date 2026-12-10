# 019: Migrate: MCP entry and credential tools name their vault

**What to build:** Decided 2026-12-03 (D2): a tool call names its vault with a separate `vault` parameter beside the entry id; entry ids and secret refs keep their format. `vault` takes an open vault's id or its name, as list results show them; a name more than one open vault has is refused and the agent must use the id. With one vault open, `vault` may be left out. With several open and `vault` left out, the call is refused with a list of the open vaults, unless it needs no vault (lists and searches cover every open vault). Never guess by searching every vault for an id. An entry id not in the named vault, or a vault that is not open, locked or soft-locked, is refused. Every list and read says which vault each item is in. Entry and credential tools name the vault they act on. Search covers every open vault, and each hit says which vault it came from. Agent writes name the vault they changed.

**Blocked by:** 006 (Secret typing rule (the leak fix)), 013 (Expand: a set of open vaults beside the single vault)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] MCP: entry and credential tools carry the vault in the decided shape, in and out.
- [x] Unit: search covers every open vault; each hit names its vault; locked vaults are skipped and the result says so; a write names the vault it changed.
- [x] Live suite `mcp`: passes.
- [x] Tool descriptions and agent instructions change in this same ticket, so external agents never call these tools the old way in between.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (if this ticket touches the secret typing rule or the approval rules, those parts) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
