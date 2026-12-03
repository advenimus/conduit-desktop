# 046: Codex chats saved and resumed

**What to build:** Codex chats are saved through the same encrypted chat store and resume on the same conversation after a restart.

**Blocked by:** 040 (Chats saved encrypted on the host), 044 (Codex chats stream a reply)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (resume with `excludeTurns: true` and page with `thread/turns/list`; re-send the full per-chat settings; a turn running when the process died comes back `interrupted`).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): a Codex chat is saved and resumes on the same conversation after restart.
- [ ] Live suite `chats`: a Codex chat survives quit and reopen.
- [ ] The features doc's edit-and-retry claim, which relies on a removed Codex call, is corrected.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
