# 079: Missed runs catch up once

**What to build:** If the host was asleep or off, or a trusted vault was not unlocked yet, the run starts once, late, as soon as it can, with a note that it ran late. Missed runs never pile up. The user is told when a run is waiting on an unlock.

**Blocked by:** 064 (Start unlock (macOS)), 078 (Scheduled chats on a timer)

**Status:** done (built and tested)

**Phase:** Phase 5: Scheduled chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (fake clock): several missed firings give exactly one late run with a note; a run waiting on an unlock tells the user.
- [x] Live suite `scheduled`: catch-up runs once.
- [x] Merged to the private integration branch, tests green, type check and build pass.
