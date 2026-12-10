# 027: Tab strip and "Open sessions" list

**What to build:** One tab strip sits over the middle pane. The chat tab is a placeholder that is always first, followed by session tabs. The "Open sessions" list shows every live session and who owns it (Manual, or an agent).

**Blocked by:** 023 (Migrate: manual sessions record their vault), 025 (New shell layout)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the chat tab is always first; session tabs follow; the list shows every live session with its owner.
- [x] A chat can stay open beside a full session tab.
- [x] Merged to the private integration branch, tests green, type check and build pass.
