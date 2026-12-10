# 100: iPad two columns and the Chats section in Settings

**What to build:** Decided by the owner on 2026-12-03: see D16 in the build README. iPad in landscape shows the chat list and the chat in two columns. Settings gets a Chats section with paired hosts and chat notifications.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] iOS package tests: the layout logic picks two columns in iPad landscape; the Settings section lists paired hosts.
- [x] Merged to the private integration branch, tests green, type check and build pass.
