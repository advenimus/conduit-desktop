# 038: Approval modes and approval cards

**What to build:** Design decision needed from the owner first: How the crowded "This asset in this chat" choice is shown (a short label with a tooltip, or a second line), and how to keep Full auto from being missed on New chat. (Decision D5 in the build README.) Each chat has an approval mode: Ask, Ask for changes or Full auto. A new chat starts in the last used mode. Questions appear as cards in the chat, with a bar above the message box that jumps to them. "This asset in this chat" covers that one asset in that one vault for the rest of the chat.

**Blocked by:** 021 (Migrate: MCP session tools name their vault), 037 (Every Claude tool call asks the user)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (with `permissionMode: 'default'` every MCP call reaches `canUseTool`, read-only hints included, so all three modes can be decided in the callback; no `bypassPermissions`).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): per mode, exactly the right classes ask; always-ask asks in every mode with Once or Deny only.
- [ ] Unit: a new chat starts in the last used mode, including Full auto; "This asset in this chat" allows that kind of action on that asset in that vault only, and only in that chat.
- [ ] Live suite `approvals`: modes and first answer wins inside a chat.
- [ ] The bar above the message box jumps to the waiting card.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (approval rules (modes, "This asset in this chat" scope, first answer wins, no timeout)) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
