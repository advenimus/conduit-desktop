# 043: Restart recovery

**What to build:** After a crash or quit, chats that were running show as paused with a note, and the agent is told its sessions are gone. A question that was waiting is asked again. Continue resumes; nothing restarts by itself.

**Blocked by:** 038 (Approval modes and approval cards), 040 (Chats saved encrypted on the host)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (Codex does not re-ask after its process dies: the open turn reads `interrupted`; a new turn on Continue asks afresh).
**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (a killed process is not re-asked by the CLI; re-ask from Conduit's record and resume with a message; do not rely on `defer`).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): a provider process dying mid-approval: after restart the question is asked again.
- [ ] Unit: running chats show paused with a note; the agent is told its sessions are gone; nothing resumes until Continue.
- [ ] Live suite `chats`: restart shows paused.
- [ ] The re-asked question goes through the same approval queue.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (the approval queue as it re-asks after restart) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
