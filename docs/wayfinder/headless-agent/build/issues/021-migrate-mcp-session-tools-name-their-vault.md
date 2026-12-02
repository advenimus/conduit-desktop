# 021: Migrate: MCP session tools name their vault

**What to build:** Design decision needed from the owner first: Whether a tool call names its vault with a vault parameter or with a vault-qualified entry id. (Decision D2 in the build README.) Opening an asset's session, the open-session list and the typing tools name their vault. The typing tools pass that vault to the secret typing rule.

**Blocked by:** 019 (Migrate: MCP entry and credential tools name their vault)

**Status:** needs-owner-decision

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] MCP: session tools carry the vault in the decided shape.
- [ ] Unit: typing tools pass the vault to the secret rule; a reference from one vault typed into a session of an asset in another vault raises an always-ask question.
- [ ] Live suite `mcp`: passes.
- [ ] Tool descriptions and agent instructions change in this same ticket.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (the secret typing rule) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
