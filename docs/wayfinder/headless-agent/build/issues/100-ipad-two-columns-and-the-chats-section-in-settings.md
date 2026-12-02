# 100: iPad two columns and the Chats section in Settings

**What to build:** Design decision needed from the owner first: iOS design items: SF Symbols for each icon, the two accent colours between phone and desktop, the crowded tab strip, Full auto being easy to miss on the phone's New chat, "This asset in this chat" on iPad, and the screens not mocked (sidebar footer Chats icon, paused and archived chats, the sideways picture, swipe actions, changing mode or reach from the header chips). (Decision D16 in the build README.) iPad in landscape shows the chat list and the chat in two columns. Settings gets a Chats section with paired hosts and chat notifications.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] iOS package tests: the layout logic picks two columns in iPad landscape; the Settings section lists paired hosts.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
