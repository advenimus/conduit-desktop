# 003: Prefactor: one tool class map

**What to build:** One table gives every one of the 75 tools its class: Look, Act or Always-ask, plus the call-dependent rules. The MCP process and the main process both read it, and it replaces the three category maps that disagree today.

**Blocked by:** 001 (Set up desktop mutation testing)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] MCP: every registered tool has exactly one class; the counts match the spec (30 Look, 43 Act, 2 Always-ask); the call-dependent rules hold: closing the chat's own session or tab is Look and anyone else's is Act, a credential read with reveal is always-ask.
- [x] Unit: the main process reads the same table and gets the same class for every tool; a tool's class does not change with the vault it targets.
- [x] The three old category maps are gone; nothing else classifies tools.
- [x] The SSH key generation tool text no longer claims it "requires user approval"; it is Act.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (the tool class map and its call-dependent rules) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
