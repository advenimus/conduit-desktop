# 011: Characterisation tests for today's single-vault behaviour

**What to build:** Tests pin today's single-vault behaviour before the refactor touches it, so every later batch can prove it changed only what it meant to.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Characterisation: a manual lock closes every session; a soft lock (another device took the vault) keeps sessions running; opening a team vault and the personal vault are mutually exclusive; idle lock; automatic unlock; the lock reason; the MCP locked errors.
- [ ] Live suites `sync` and `ownership`: pass, recorded as the baseline. Left: no baseline was recorded before the single-vault code was replaced; the same suites pass in the full run of 2026-12-08.
- [x] No product code changes.
- [x] Each test that pins behaviour the spec will change (such as mutual exclusivity) is marked, so the contract ticket flips it on purpose.
- [x] Merged to the private integration branch, tests green, type check and build pass.
