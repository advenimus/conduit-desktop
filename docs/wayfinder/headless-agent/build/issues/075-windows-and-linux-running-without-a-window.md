# 075: Windows and Linux running without a window

**What to build:** Decided by the owner on 2026-12-03: see D13 in the build README. Chats and sessions keep running with no window on Windows and Linux: hidden web sessions, the tray, start at login and key storage. On Windows, agent web sessions opened with no window use the Chromium engine, per the research recommendation.

**Blocked by:** 007 (The "Allow external agents" switch), 057 (Spike: Windows without a window), 058 (Spike: Linux without a window), 067 (Web sessions in a hidden session host window (macOS)), 072 (Running from the tray (macOS))

**Status:** done; owner or hardware step left: Windows and Linux machine checklists

**Phase:** Phase 4: Trusted vaults and running from the tray

**Findings:** [findings/057-058-windows-linux-from-docs.md](../findings/057-058-windows-linux-from-docs.md) (answered from primary sources on 2026-12-07, no Windows or Linux machine yet; each answer is tagged verified from source or unproven, with an owner checklist per VM).

**Type:** HITL (Windows machine, Linux machine)

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: per-OS tray and start-at-login logic with OS calls faked.
- [ ] Windows test path: hidden web sessions, tray and start at login on a real Windows machine. (Owner checklist W1 to W7 in the findings.)
- [ ] Windows test path: with "Allow external agents" on, the named pipe still refuses a connection from another Windows user account. (Proven from source and pinned in `listen-access.ts` at 100 percent mutation; owner checklist W8 and W9.)
- [ ] Live suites `trust`, `chats` and `external-agents`: pass on Linux. (Cannot run on this Mac; owner checklist L9. They pass on macOS, showing macOS unchanged.)
- [x] A Linux desktop with no tray still has a way back into the app. (Closing minimises the window when no status notifier host is registered; owner checklist L3.)
- [x] Merged to the private integration branch, tests green, type check and build pass.

**Choices made while building (decided by default on 2026-12-07; the owner may revisit):**

- A Linux desktop "shows a tray" when a status notifier host is registered, the same check Electron's tray makes. An X11 desktop with only an old XEmbed tray gets the minimised window, the safe side.
- The Windows tray keeps a left click for the window and a right click for the menu, as the shipped Windows build did.
- The Windows login entry is named after the build ("Conduit" or "Conduit Dev"), so the dev build never replaces the installed one.
- The Start at login switch stays in the tray menu only, as on macOS, so a Linux desktop with no tray has no way to turn it on.
- The pipe name is not changed: making it per account needs the agent configs that carry it migrated, and stopping another account from taking it first needs an owner decision (findings, weaknesses 1 and 2).
