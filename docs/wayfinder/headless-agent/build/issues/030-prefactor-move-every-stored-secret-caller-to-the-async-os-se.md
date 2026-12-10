# 030: Prefactor: move every stored-secret caller to the async OS secure-store API

**What to build:** Every caller of the OS secure store moves to the async API. The sync API is deprecated in Electron 45 and removed in 46, and saved chats will be built on the async one.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: each caller goes through the async API; values stored before the move still read back.
- [x] A guard test fails if a sync secure-store call returns.
- [x] Merged to the private integration branch, tests green, type check and build pass.
