# 008: External agent approval mode and tool classes

**What to build:** With "Allow external agents" on, every external agent call is checked against the tool classes under the single external agent approval mode. The mode starts at Ask for changes and can be changed in settings. Always-ask actions ask in every mode. A locked vault stays closed to external agents.

**Blocked by:** 003 (Prefactor: one tool class map), 004 (Prefactor: one approval queue with no timeout), 007 (The "Allow external agents" switch)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: each class against each mode (Ask asks for Look and Act; Ask for changes asks for Act; Full auto asks for neither); always-ask asks in every mode with Once or Deny only; a locked vault refuses every call.
- [x] MCP: the classes reach external agent calls unchanged.
- [x] Live suite `approvals`: a question from an external agent pops up from Conduit and the first answer wins.
- [x] Live suite `external-agents`: with the switch on, one mode covers every external agent and starts at Ask for changes.
- [x] The secret typing rule applies to external agents the same way.
- [x] Questions pop up from Conduit's own approval dialog.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (approval rules as they apply to external agents) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
