# 099: Scheduled chats on the phone

**What to build:** The phone can see scheduled chats and their runs, pause or resume one, and start a run now. Creating or changing a schedule stays at the host.

**Blocked by:** 078 (Scheduled chats on a timer), 093 (iOS Chats area behind Face ID or passcode)

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] iOS package tests: list, pause, resume and run now.
- [ ] Unit: the host refuses schedule creation or change from a remote.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
