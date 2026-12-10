# 083: Set up iOS mutation testing

**What to build:** Muter runs on the ConduitSync package and the app target, so pairing and the Face ID gate can be held to 80 percent.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (a native arm64 shell on the Mac; the agent shell runs Rosetta x64)

- [x] Check: a Muter run on ConduitSync completes and prints a score; a run on the app target completes or its blocker is written up.
- [x] How to run Muter is written in the iOS contributor docs.
- [x] Merged to the private integration branch, tests green, type check and build pass.
