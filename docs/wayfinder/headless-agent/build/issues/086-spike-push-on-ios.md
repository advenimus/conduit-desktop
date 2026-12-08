# 086: Spike: push on iOS

**What to build:** Check how push and background fetch really behave on iOS before designing press and hold.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (Apple push certificates, iOS device)

**Findings:** [086-push-on-ios.md](../findings/086-push-on-ios.md)

- [ ] Answer: Can the notification extension fetch the question from the host with the pairing keys, within its memory and time limits, and how does it get the keys?
- [ ] Answer: Do APNs sandbox pushes arrive through Appwrite Messaging?
- [ ] Answer: How does iOS Realtime behave through background and foreground?
- [ ] Findings written up and linked from the tickets they gate: 097 (Push with press and hold).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
