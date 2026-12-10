# 092: Host side of the remote chat link

**What to build:** Over the pairing link, a remote can list and read the host's chats, send messages, and start a chat with an approval mode and vault reach.

**Blocked by:** 089 (Pair a remote from the host)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Findings:** [findings/085-handshake-library.md](../findings/085-handshake-library.md) ("What tickets 088 to 092 must do"). Short answer: requests travel only in transport messages after the handshake and the confirm, never in handshake payloads; any decrypt failure or out-of-order sequence number ends the session; requests repeated after a reconnect need their own ids, because the counter does not span sessions; split anything over about 64 KB.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: each remote request maps to the host's chat actions; requests from an unpaired link are refused.
- [x] Live suite `pairing`: the stand-in remote reads a chat and sends a message.
- [x] A remote can never take over a session by hand.
- [x] Merged to the private integration branch, tests green, type check and build pass.
