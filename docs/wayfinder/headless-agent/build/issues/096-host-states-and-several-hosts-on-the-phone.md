# 096: Host states and several hosts on the phone

**What to build:** When the host is off or asleep, the phone shows only its name and when it was last seen, and keeps no chat history. When the host needs an unlock, its chats show paused with a banner and New chat is off. With several hosts, a Needs you section across them sits on top.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] iOS package tests: each host state shows as stated; Needs you gathers questions across hosts.
- [ ] Unit: the host reports "needs unlock" after a restart until someone unlocks.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
