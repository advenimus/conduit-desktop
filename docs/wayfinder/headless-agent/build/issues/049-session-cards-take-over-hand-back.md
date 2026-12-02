# 049: Session cards, Take over, Hand back

**What to build:** A session an agent opens shows as a session card in the chat. The card opens to a full tab. Take over opens the full tab and pauses the agent on that session; Hand back gives it back. A bar in the tab says who is driving.

**Blocked by:** 027 (Tab strip and "Open sessions" list), 036 (Tracer: a Claude chat streams a reply)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: a card appears when an agent opens a session; Take over pauses the agent on that session; Hand back resumes it; the bar shows who is driving.
- [ ] Take over always opens the full tab.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
