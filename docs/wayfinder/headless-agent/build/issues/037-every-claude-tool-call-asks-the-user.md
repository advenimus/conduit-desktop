# 037: Every Claude tool call asks the user

**What to build:** Every tool call from a Claude chat raises a question in the approval queue, as in Ask mode, and the agent goes on or stops by the answer.

**Blocked by:** 003 (Prefactor: one tool class map), 004 (Prefactor: one approval queue with no timeout), 036 (Tracer: a Claude chat streams a reply)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (`canUseTool` waited 150 minutes with no timeout; a hook past its timeout blocks the call; do not return the offered `suggestions`; keep the input stream open).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): every tool call raises a question; Once lets the call run; Deny with a note reaches the agent; a long wait never times out (fake clock).
- [ ] Live suite `chats`: a tool call asks and the answer is applied.
- [ ] The long wait happens in the tool approval callback, never in a hook (hooks time out).
- [ ] Every question names the vault.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
