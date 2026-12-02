# 020: Migrate: MCP document and knowledge base tools name their vault

**What to build:** Design decision needed from the owner first: Whether a tool call names its vault with a vault parameter or with a vault-qualified entry id. (Decision D2 in the build README.) Document and knowledge base tools name their vault the same way entry tools do. Reads search every open vault, and writes name the vault they changed.

**Blocked by:** 019 (Migrate: MCP entry and credential tools name their vault)

**Status:** needs-owner-decision

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] MCP: document and knowledge base tools carry the vault in the decided shape.
- [ ] Unit: reads cover every open vault and each hit names its vault; writes name the vault they changed.
- [ ] Live suite `mcp`: passes.
- [ ] Tool descriptions and agent instructions change in this same ticket.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (if this ticket touches the secret typing rule or the approval rules, those parts) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
