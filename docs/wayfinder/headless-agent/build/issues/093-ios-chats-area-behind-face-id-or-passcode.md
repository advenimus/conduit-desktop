# 093: iOS Chats area behind Face ID or passcode

**What to build:** Design decision needed from the owner first: iOS design items: SF Symbols for each icon, the two accent colours between phone and desktop, the crowded tab strip, Full auto being easy to miss on the phone's New chat, "This asset in this chat" on iPad, and the screens not mocked (sidebar footer Chats icon, paused and archived chats, the sideways picture, swipe actions, changing mode or reach from the header chips). (Decision D16 in the build README.) Chats opens full screen over the app, behind Face ID or the phone's passcode. Each host's list has All chats, Needs you and Scheduled views. With one host, the phone skips the host list. Chats works with no vault open on the phone.

**Blocked by:** 083 (Set up iOS mutation testing), 090 (Pair from the phone), 092 (Host side of the remote chat link)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] iOS package tests: Face ID or passcode is asked after the app was away more than about a minute and not for every message; the three views list the right chats; one host skips the host list.
- [ ] Reached from a Chats row on the vault list and a Chats button in the tab strip.
- [ ] The phone's own vaults stay locked.
- [ ] Chats logic lives in packages so Muter reaches it; views stay thin.
- [ ] Mutation run (Muter) on the security parts touched here (the Face ID gate) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
