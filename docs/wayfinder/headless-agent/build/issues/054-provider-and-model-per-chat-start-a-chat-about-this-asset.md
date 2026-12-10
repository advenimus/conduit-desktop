# 054: Provider and model per chat; "Start a chat about this asset"

**What to build:** The provider is picked when a chat starts and stays fixed; the model can change within it. Switching provider starts a new chat that can carry over a summary. "Start a chat about this asset" is offered on manual sessions and on assets.

**Blocked by:** 027 (Tab strip and "Open sessions" list), 044 (Codex chats stream a reply)

**Status:** built; gap being closed (2026-12-09)

**Left:** a component test for the asset menu item that starts a chat.

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the provider cannot change inside a chat; the model can; a new chat can carry a summary; "Start a chat about this asset" starts a chat with that asset in context. Left: the asset menu item has no component test of its own; the shared function behind it is tested.
- [x] Merged to the private integration branch, tests green, type check and build pass.
