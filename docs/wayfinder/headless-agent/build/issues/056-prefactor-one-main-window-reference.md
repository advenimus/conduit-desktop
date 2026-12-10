# 056: Prefactor: one main window reference

**What to build:** The chat path stops looking up "the first window" and uses one main window reference. A second app launch now updates that reference when it recreates the window. This must land before a second long-lived window exists.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: a second launch that recreates the window updates the main window reference (written first, failing); the chat path uses the main window reference with two windows open.
- [x] No "first window" lookups remain in the chat path.
- [x] Merged to the private integration branch, tests green, type check and build pass.
