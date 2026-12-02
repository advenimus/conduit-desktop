# 010: Desktop action log

**What to build:** Design decision needed from the owner first: What the desktop action log records, how long it keeps it, and where it is shown. (Decision D1 in the build README.) The main process logs every vault-touching call from agents and external agents: which agent, which tool, which vault, which entry, and the result, with secrets redacted. For an external agent, the agent is the program name it declares about itself. Conduit cannot check that name, so the log and its screen label it as self-declared. A screen shows the log. Today direct socket calls leave no trace.

**Blocked by:** 002 (Prefactor: every session records where it came from), 008 (External agent approval mode and tool classes)

**Status:** needs-owner-decision

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: each vault-touching call writes exactly one record; no secret value appears in any record; a direct socket call is logged the same as one from the MCP process.
- [ ] Live suite `external-agents`: an external agent's call shows in the log with its self-declared program name, labelled as self-declared.
- [ ] Team vault events also go to the team audit log.
- [ ] A screen shows the log.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
