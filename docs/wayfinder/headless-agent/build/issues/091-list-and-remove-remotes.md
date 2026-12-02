# 091: List and remove remotes

**What to build:** The host lists every paired phone with when each was last used. A phone can be removed from the host or from any signed-in device, and loses access at once. A removed phone shows a "removed" screen once, then drops that host.

**Blocked by:** 090 (Pair from the phone)

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: a removed pairing is refused at once.
- [ ] Unit: the host list shows last used.
- [ ] Live suite `pairing`: remove from the host and from another device.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
