# 005: Live suite skeletons: approvals and external-agents

**What to build:** Two new live suites exist with the harness plumbing they need: connecting a test MCP client as an external program, and answering a question inside the app. Each has one passing smoke scenario.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Live suite `approvals`: one smoke scenario passes.
- [x] Live suite `external-agents`: one smoke scenario passes.
- [x] The harness can connect a test MCP client as an external program and can answer a question shown in the app.
- [x] Both suites run fully isolated like the existing suites and are listed in the live harness readme.
- [x] Merged to the private integration branch, tests green, type check and build pass.
