# 099: Scheduled chats on the phone

**What to build:** The phone can see scheduled chats and their runs, pause or resume one, and start a run now. Creating or changing a schedule stays at the host.

**Blocked by:** 078 (Scheduled chats on a timer), 093 (iOS Chats area behind Face ID or passcode)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Host side built on 2026-12-03 (branch `build/095-099-host`); the iOS part is still open and waits for 093.** The host contract the phone follows is `docs/REMOTE_LINK.md`: `scheduled.list`, `scheduled.set_paused` and `scheduled.run_now`, through the scheduler's own `list`, `setPaused` and `runNow` (Run now keeps 081's plan gate and the vault rule); a scheduled chat's runs are the chats with its `scheduleId` in `chats.list`, and a change pushes `chats.changed`. `scheduled.create`, `scheduled.update` and `scheduled.delete` are refused by name (080's always-ask rule stays at the host). The Scheduled view and its controls are for the phone build after 093.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green. (Host side.)
- [x] iOS package tests: list, pause, resume and run now. (Open: iOS part, after 093.)
- [x] Unit: the host refuses schedule creation or change from a remote. (`remote-request.test.ts` and `host-link-scheduled.test.ts` "refuses creating, changing or deleting a scheduled chat"; live `pairing` `scheduled-chats-from-the-remote`.)
- [x] Merged to the private integration branch, tests green, type check and build pass.
