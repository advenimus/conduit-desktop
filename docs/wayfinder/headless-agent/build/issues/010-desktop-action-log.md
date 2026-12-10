# 010: Desktop action log

**What to build:** Owner decision D1 (settled 2026-12-02):

- **Records:** each agent action on a vault: time, which agent, which chat if any (empty for now; external agents have none), the tool, the vault and asset, the result (ran, denied, failed, refused), and the approval answer that allowed it (none needed, Once, This asset in this chat, or the mode that let it run). External agents' program names are self-declared, so they are stored and shown marked "self-declared". Secret values are never written, nor are secret refs' resolved values; typed text is redacted the same way the existing output scrubbing does, and when in doubt the text is left out.
- **Keeps:** 90 days, then older records are deleted.
- **Stored:** only on this computer, encrypted at rest, never synced to other devices or the server. The key source follows how the repo already protects local secrets.
- **Team vaults:** actions on a team vault also go to the team audit log, as today.
- **Shown:** an "Agent activity" screen in Settings, filterable by vault and agent.

The main process logs every vault-touching call from agents and external agents: which agent, which tool, which vault, which entry, and the result, with secrets redacted. For an external agent, the agent is the program name it declares about itself. Conduit cannot check that name, so the log and its screen label it as self-declared. A screen shows the log. Today direct socket calls leave no trace.

**Blocked by:** 002 (Prefactor: every session records where it came from), 008 (External agent approval mode and tool classes)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: each vault-touching call writes exactly one record; no secret value appears in any record; a direct socket call is logged the same as one from the MCP process.
- [x] Live suite `external-agents`: an external agent's call shows in the log with its self-declared program name, labelled as self-declared.
- [x] Team vault events also go to the team audit log.
- [x] A screen shows the log.
- [x] Merged to the private integration branch, tests green, type check and build pass.
