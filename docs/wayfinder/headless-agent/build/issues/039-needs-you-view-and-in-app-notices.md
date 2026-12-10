# 039: "Needs you" view and in-app notices

**What to build:** A "Needs you" view lists every question waiting across chats, with a count, and normal questions can be answered from it. In-app notices tell the user when an agent needs them.

**Blocked by:** 038 (Approval modes and approval cards)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the count matches waiting questions; answering from the view resolves the chat's card.
- [x] Live suite `approvals`: answer from "Needs you"; the first answer wins between the card and the view.
- [x] Always-ask questions open the chat to answer.
- [x] Merged to the private integration branch, tests green, type check and build pass.
