# 011: Characterisation tests for today's single-vault behaviour

**What to build:** Tests pin today's single-vault behaviour before the refactor touches it, so every later batch can prove it changed only what it meant to.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Characterisation: a manual lock closes every session; a soft lock (another device took the vault) keeps sessions running; opening a team vault and the personal vault are mutually exclusive; idle lock; automatic unlock; the lock reason; the MCP locked errors.
- [ ] Live suites `sync` and `ownership`: pass, recorded as the baseline.
- [ ] No product code changes.
- [ ] Each test that pins behaviour the spec will change (such as mutual exclusivity) is marked, so the contract ticket flips it on purpose.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
