# 076: Soaks of 30 minutes and 2 hours on a packaged, signed macOS build

**What to build:** Run chats with web, RDP and VNC sessions for 30 minutes and for 2 hours on a packaged, signed macOS build with no window, including screen lock and sleep and wake.

**Blocked by:** 067 (Web sessions in a hidden session host window (macOS)), 068 (Agent RDP sessions attach to a window opened later), 070 (Agent VNC tools work with no view), 071 (VNC view as a frame viewer), 072 (Running from the tray (macOS))

**Status:** done; owner or hardware step left: RDP soak, screen lock, sleep and wake check

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (packaged, signed macOS build)

**Findings:** [findings/076-soaks.md](../findings/076-soaks.md) (the soak runs, two faults fixed, and the owner's screen lock and sleep check).

- [ ] Soak: 30 minutes and 2 hours with sessions from every kind, no window, screen lock, and sleep and wake.
- [x] Memory, CPU and any failed capture are written up.
- [x] Any fault found is fixed with a failing test first, or filed as its own ticket.
- [x] Merged to the private integration branch, tests green, type check and build pass.
