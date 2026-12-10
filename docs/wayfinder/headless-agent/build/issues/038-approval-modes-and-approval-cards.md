# 038: Approval modes and approval cards

**What to build:** Decision D5 (decided by default on 2026-12-03 while the owner was away; the owner may revisit): the "This asset in this chat" choice shows as the short label "This asset", with the tooltip "Allow this kind of action on this asset for the rest of this chat". Full auto is kept from being missed on New chat by a distinct warning colour on the mode control and a one-line note under it while Full auto is picked ("Actions run without asking. Always-ask actions still ask."). Also decided while building: "This asset in this chat" allows the class of the call the user answered on that asset in that vault for the rest of that chat (allowing Act covers Act and Look; allowing Look covers Look only), never an always-ask action; it is offered only when the call names an asset; it is recorded in the chat's events so a chat that carries on after a restart can read it back. Each chat has an approval mode: Ask, Ask for changes or Full auto. A new chat starts in the last used mode. Questions appear as cards in the chat, with a bar above the message box that jumps to them. "This asset in this chat" covers that one asset in that one vault for the rest of the chat.

**Blocked by:** 021 (Migrate: MCP session tools name their vault), 037 (Every Claude tool call asks the user)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (with `permissionMode: 'default'` every MCP call reaches `canUseTool`, read-only hints included, so all three modes can be decided in the callback; no `bypassPermissions`).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): per mode, exactly the right classes ask; always-ask asks in every mode with Once or Deny only.
- [x] Unit: a new chat starts in the last used mode, including Full auto; "This asset in this chat" allows that kind of action on that asset in that vault only, and only in that chat.
- [x] Live suite `approvals`: modes and first answer wins inside a chat.
- [x] The bar above the message box jumps to the waiting card.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (approval rules (modes, "This asset in this chat" scope, first answer wins, no timeout)) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
