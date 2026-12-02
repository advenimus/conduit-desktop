# 089: Pair a remote from the host

**What to build:** Design decision needed from the owner first: How the relay service is deployed and monitored, and whether pairing records and presence use backend tables. (Decision D15 in the build README.) The host shows a QR code that expires after a few minutes. Both sides show a short code the user confirms on both. Pairing makes fresh per-device and per-link keys (never the existing per-user device key), with a handshake that has forward secrecy and replay protection. Proven against the stand-in remote.

**Blocked by:** 085 (Spike: Noise-style handshake library for Node and Swift), 087 (Live suite skeleton: pairing), 088 (Relay service)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: pairing rows are created only for the same account and refused after the QR expires.
- [ ] Unit: codes match only on a real pair; keys are fresh per link; a replayed message is refused.
- [ ] Live suite `pairing`: pair the stand-in remote.
- [ ] A paired phone does not use up a device slot.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (pairing and its encryption) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
