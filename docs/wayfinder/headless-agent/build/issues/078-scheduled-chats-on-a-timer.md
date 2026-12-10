# 078: Scheduled chats on a timer

**What to build:** A scheduled chat runs by itself every day, week or month at a set time, or every so many hours. Each scheduled chat has its own approval mode. Each run shows as a normal chat and pauses on "needs you" when it needs the user. Scheduled chats sit in their own group in the chat list.

**Blocked by:** 042 (Chat list), 072 (Running from the tray (macOS)), 077 (Live suite skeleton: scheduled)

**Status:** done (built and tested)

**Phase:** Phase 5: Scheduled chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (fake clock): runs fire on each timer kind; each run shows as a chat; a run that needs the user pauses and waits, never timing out.
- [x] Live suite `scheduled`: a run pauses on "needs you".
- [x] Always-ask actions in a run always wait.
- [x] No cap on the number of scheduled chats.
- [x] Merged to the private integration branch, tests green, type check and build pass.
