# 041: Screenshots in saved chats and the 30-day drop

**What to build:** Design decision needed from the owner first: How to handle, and tell the user, that saved screenshots can hold secrets that scrubbing misses. (Decision D6 in the build README.) Screenshots are saved with the chat, encrypted the same way, and screenshots older than 30 days are dropped to save space. The chat text stays.

**Blocked by:** 040 (Chats saved encrypted on the host)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit (fake clock): screenshots save encrypted with the chat; at 30 days they are dropped and newer ones kept; the chat text stays.
- [ ] The user is told about screenshots and secrets as the decision says.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (chat storage encryption as it covers screenshots) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
