# 032: Spike: Codex provider checks

**What to build:** Answer the open questions about driving the user's own signed-in Codex through its app-server.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** HITL (provider sign-in: Codex signed in on the test Mac)

- [ ] Answer: Do parallel turns work on one app-server?
- [ ] Answer: Can the built-in shell tools be removed?
- [ ] Answer: Can the user's own config be ignored for Conduit's threads?
- [ ] Answer: What is the real tool timeout (docs say 60 s, source says 300 s)?
- [ ] Answer: What memory and CPU do five chats in parallel use?
- [ ] Findings written up and linked from the tickets they gate: 033 (Provider stand-ins).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
