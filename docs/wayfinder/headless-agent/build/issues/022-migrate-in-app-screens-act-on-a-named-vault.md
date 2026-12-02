# 022: Migrate: in-app screens act on a named vault

**What to build:** The entry, folder, secret, knowledge base, dashboard and import and export screens act on the vault they name, not on a single active vault.

**Blocked by:** 014 (Expand: the renderer vault store holds several open vaults)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: each screen acts on the vault it names when two vaults are open.
- [ ] Live suite `resilience`: passes.
- [ ] Import asks which vault to import into when more than one is open.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
