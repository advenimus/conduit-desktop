# 092: Host side of the remote chat link

**What to build:** Over the pairing link, a remote can list and read the host's chats, send messages, and start a chat with an approval mode and vault reach.

**Blocked by:** 089 (Pair a remote from the host)

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: each remote request maps to the host's chat actions; requests from an unpaired link are refused.
- [ ] Live suite `pairing`: the stand-in remote reads a chat and sends a message.
- [ ] A remote can never take over a session by hand.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
