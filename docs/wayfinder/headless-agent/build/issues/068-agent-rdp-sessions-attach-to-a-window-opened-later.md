# 068: Agent RDP sessions attach to a window opened later

**What to build:** An RDP session an agent opened with no window can send its frames to a window opened later.

**Blocked by:** 056 (Prefactor: one main window reference)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: a session opened with no window attaches to a window opened later and frames arrive.
- [x] Merged to the private integration branch, tests green, type check and build pass.
