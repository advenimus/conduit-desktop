# 101: Phone phase final integration check

**What to build:** The phone phase is checked end to end before it leaves the private branches.

**Blocked by:** 091 (List and remove remotes), 095 (Rewind and session pictures on the phone), 096 (Host states and several hosts on the phone), 097 (Push with press and hold), 098 (Paid gate for pairing and the Free plan sheet), 099 (Scheduled chats on the phone), 100 (iPad two columns and the Chats section in Settings)

**Status:** done; owner or hardware step left: production-sized relay run, TestFlight check, go-ahead to publish

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (iOS device, TestFlight)

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Load: the relay holds the stated load on a production-sized server.
- [x] Live suite `pairing`: passes.
- [x] Mutation: full runs on both repos meet 80 percent on the security parts.
- [x] Release notes for the desktop host update and the iOS release are written.
- [x] Nothing is pushed to the public repo until the owner says it is ready.
- [x] Merged to the private integration branch, tests green, type check and build pass.
