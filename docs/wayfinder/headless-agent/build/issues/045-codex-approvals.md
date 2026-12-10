# 045: Codex approvals

**What to build:** Codex tool calls ask through the same approval modes and cards as Claude chats. The other approval requests Codex can send are answered so a chat never hangs.

**Blocked by:** 038 (Approval modes and approval cards), 044 (Codex chats stream a reply)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (approval request shape and per-mode behaviour recorded; `apply_patch` cannot be removed and asks `item/fileChange/requestApproval`, always decline; approval waits have no timeout and cost no model requests; `waitingOnApproval` thread flag).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): tool approval requests become questions per mode; command, file change and permission requests are answered so the chat never hangs; replies are only accept, decline or cancel, never "always".
- [x] Unit: each tool's approval setting is generated from the tool class map.
- [x] Live suite `approvals`: passes with a Codex chat.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (approval rules as they apply to Codex chats) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
