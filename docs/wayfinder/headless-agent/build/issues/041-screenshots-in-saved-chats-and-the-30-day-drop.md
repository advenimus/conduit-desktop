# 041: Screenshots in saved chats and the 30-day drop

**What to build:** Decision D6: screenshots an agent took as tool results are kept only on this computer, encrypted with the chat's key, each in its own encrypted file beside the chat file, and dropped after 30 days; the chat keeps a "Screenshot removed after 30 days" placeholder. Session card pictures are live and are not saved. The user is told plainly once, in the chat and in Settings, that screenshots are kept encrypted on this computer for 30 days and can show anything that was on screen, including secrets; "Delete screenshots now" in Settings removes them all (decided by default on 2026-12-03 while the owner was away; the owner may revisit). Screenshots are saved with the chat, encrypted the same way, and screenshots older than 30 days are dropped to save space. The chat text stays.

**Blocked by:** 040 (Chats saved encrypted on the host)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (fake clock): screenshots save encrypted with the chat; at 30 days they are dropped and newer ones kept; the chat text stays.
- [x] The user is told about screenshots and secrets as the decision says.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (chat storage encryption as it covers screenshots) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
