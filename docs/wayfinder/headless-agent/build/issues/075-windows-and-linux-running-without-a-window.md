# 075: Windows and Linux running without a window

**What to build:** Design decision needed from the owner first: Windows and Linux specifics for the tray, start at login and key storage. (Decision D13 in the build README.) Chats and sessions keep running with no window on Windows and Linux: hidden web sessions, the tray, start at login and key storage. On Windows, agent web sessions opened with no window use the Chromium engine, per the research recommendation.

**Blocked by:** 007 (The "Allow external agents" switch), 057 (Spike: Windows without a window), 058 (Spike: Linux without a window), 067 (Web sessions in a hidden session host window (macOS)), 072 (Running from the tray (macOS))

**Status:** needs-owner-decision

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (Windows machine, Linux machine)

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: per-OS tray and start-at-login logic with OS calls faked.
- [ ] Windows test path: hidden web sessions, tray and start at login on a real Windows machine.
- [ ] Windows test path: with "Allow external agents" on, the named pipe still refuses a connection from another Windows user account.
- [ ] Live suites `trust`, `chats` and `external-agents`: pass on Linux.
- [ ] A Linux desktop with no tray still has a way back into the app.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
