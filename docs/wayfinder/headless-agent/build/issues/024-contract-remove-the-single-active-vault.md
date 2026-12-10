# 024: Contract: remove the single active vault

**What to build:** The old single-vault accessors and the team manager's single slot are deleted. A test fails if either comes back.

**Blocked by:** 015 (Migrate: locking works per vault), 016 (Migrate: open several vaults at once (sync slot and leases)), 017 (Migrate: startup vault, automatic unlock and Touch ID per vault), 018 (Migrate: backups per vault), 019 (Migrate: MCP entry and credential tools name their vault), 020 (Migrate: MCP document and knowledge base tools name their vault), 021 (Migrate: MCP session tools name their vault), 022 (Migrate: in-app screens act on a named vault), 023 (Migrate: manual sessions record their vault)

**Status:** built; gap being closed (2026-12-09)

**Left:** the guard test also covers `src/` and `mcp/`.

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: a guard test fails if the single-vault accessors or the single team slot return; the full unit suite passes. Left: the guard scans `electron/` only; it is being widened to `src/` and `mcp/`.
- [x] Characterisation: tests marked as changing by the spec are flipped on purpose, each change named; the rest still pass.
- [x] Live suites `sync`, `ownership`, `mcp` and `lifecycle`: pass.
- [x] No caller of the old accessors remains.
- [x] Merged to the private integration branch, tests green, type check and build pass.
