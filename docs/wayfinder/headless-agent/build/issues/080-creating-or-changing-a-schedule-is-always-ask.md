# 080: Creating or changing a schedule is always-ask

**What to build:** An agent can suggest a scheduled chat, but creating or changing one is an always-ask action in every mode.

**Blocked by:** 038 (Approval modes and approval cards), 078 (Scheduled chats on a timer)

**Status:** done (built and tested)

**Phase:** Phase 5: Scheduled chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: creating or changing a schedule from a chat asks in every mode with Once or Deny only.
- [x] MCP: the schedule tool is classed always-ask.
- [x] The user can still create scheduled chats in the app without a question.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (the always-ask rule for creating or changing a schedule) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
