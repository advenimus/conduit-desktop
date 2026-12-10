# 081: Paid plan gate for scheduled chats

**What to build:** Decided: both. The server decides: before a run starts, the desktop asks the `scheduled_runs_allowed` server function, which allows runs for a team member or a tier with `scheduled_chats_enabled` (Free off, Pro and Team on) and refuses everything else. The desktop enforces that answer in the scheduler's check and fire steps (a refused run waits as "needs Pro or Team", never raising the unlock notice) and refuses Run now. When the server cannot be reached, the plan the app last read from the server decides (the signed-in profile, else the cached tier copy up to 7 days old), as for cloud backup. Local mode and signed out count as Free. (decided by default on 2026-12-03 while the owner was away; the owner may revisit) (Decision D14 in the build README.) Scheduled chats are for Pro and Team. When a paid plan ends, runs stop but scheduled chats are kept; they run again on renewal.

**Blocked by:** 078 (Scheduled chats on a timer)

**Status:** done (built and tested)

**Phase:** Phase 5: Scheduled chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Server: the plan gate refuses runs on Free and allows them on Pro and Team.
- [x] Unit: runs stop when the plan ends and resume on renewal with schedules kept.
- [x] Merged to the private integration branch, tests green, type check and build pass.
