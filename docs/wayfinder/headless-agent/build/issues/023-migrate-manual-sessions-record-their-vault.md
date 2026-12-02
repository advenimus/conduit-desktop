# 023: Migrate: manual sessions record their vault

**What to build:** SSH, RDP, VNC, web and command sessions opened from the screens record their vault, entry and Manual as the opener.

**Blocked by:** 002 (Prefactor: every session records where it came from), 014 (Expand: the renderer vault store holds several open vaults)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: each manual session kind records vault, entry and Manual.
- [ ] Locking a vault closes its manual sessions and no others.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
