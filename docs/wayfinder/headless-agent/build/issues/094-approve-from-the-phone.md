# 094: Approve from the phone

**What to build:** Design decision needed from the owner first: iOS design items: SF Symbols for each icon, the two accent colours between phone and desktop, the crowded tab strip, Full auto being easy to miss on the phone's New chat, "This asset in this chat" on iPad, and the screens not mocked (sidebar footer Chats icon, paused and archived chats, the sideways picture, swipe actions, changing mode or reach from the header chips). (Decision D16 in the build README.) Normal questions take one tap from the phone. Always-ask questions need Face ID or the passcode each time. Each approval is bound to the approval id, the exact call and an expiry, and the host re-checks all three. A reveal approved from the phone goes to the agent, never onto the phone's screen.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the host refuses an approval with a wrong id, a different call, or past its expiry; the first answer wins across devices.
- [ ] iOS package tests: always-ask needs Face ID or passcode; a reveal shows nothing on the phone.
- [ ] Live suite `pairing`: approve from the stand-in remote.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (remote approval binding and the Face ID gate) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
