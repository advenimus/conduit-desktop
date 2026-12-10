# 002: Prefactor: every session records where it came from

**What to build:** Every place that opens a session (manual and agent; SSH, RDP, VNC, web, local shell, command) registers it through one session record: the vault (today's single open vault), the entry, and who opened it (Manual, or which agent). The "open sessions" list reads entries from this record instead of guessing them from host and port. Later tickets key this record by several vaults and add the owning chat.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Characterisation: today's open-session list output for manual and agent sessions, pinned before any change.
- [x] Unit: each of the seven open paths registers exactly one record with vault, entry and opener; a local shell and a server the agent typed in record no entry; the list reads the entry from the record, not from host and port.
- [x] All seven open paths go through the one record; no path registers a session any other way.
- [x] No visible change to the user except the open-session list no longer mislabels sessions that share a host and port.
- [x] Merged to the private integration branch, tests green, type check and build pass.
