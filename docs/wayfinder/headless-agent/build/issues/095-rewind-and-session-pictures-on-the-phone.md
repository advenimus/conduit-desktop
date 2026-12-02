# 095: Rewind and session pictures on the phone

**What to build:** Long-press your own message to rewind, with a one-time tip. Session pictures refresh only while on screen and cannot be saved or shared.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] iOS package tests: long-press rewind sends the rewind to the host; pictures refresh only while visible.
- [ ] Unit: the host applies a remote rewind like a local one.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
