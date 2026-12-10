# 029: Remove the six other terminal agents

**What to build:** Grok, Cursor, OpenClaw, Gemini, Copilot and OpenCode are removed. Only Claude and Codex remain as terminal agents.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the terminal agent list holds only Claude and Codex; a saved setting naming a removed agent falls back cleanly.
- [x] The features doc no longer lists the removed agents.
- [x] Merged to the private integration branch, tests green, type check and build pass.
