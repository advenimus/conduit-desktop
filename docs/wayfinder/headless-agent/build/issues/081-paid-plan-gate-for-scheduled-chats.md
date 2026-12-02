# 081: Paid plan gate for scheduled chats

**What to build:** Design decision needed from the owner first: How the scheduled chat paid gate is enforced: a client check, a server check, or both. (Decision D14 in the build README.) Scheduled chats are for Pro and Team. When a paid plan ends, runs stop but scheduled chats are kept; they run again on renewal.

**Blocked by:** 078 (Scheduled chats on a timer)

**Status:** needs-owner-decision

**Phase:** Phase 5: Scheduled chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: the plan gate refuses runs on Free and allows them on Pro and Team.
- [ ] Unit: runs stop when the plan ends and resume on renewal with schedules kept.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
